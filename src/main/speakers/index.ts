// ============================================
// SPEAKERS — распознавание говорящих, фасад
// ============================================
// Для каждой реплики сверяем голосовой отпечаток (embedder) с локальной галереей
// (gallery) и добавляем метку `[Имя]:` в контекст LLM. Слой — front-end голосового
// пайплайна РЯДОМ со STT (вход — тот же WAV из Orchestrator.handleUtterance),
// до запуска агентского цикла.
//
// Здесь: тогл настройки (electron-store `speakerIdEnabled`), гейты длительности,
// порог «свой/незнакомый», состояние «эмбеддинг последней голосовой реплики» для
// casual-регистрации голосом (инструменты enroll_speaker/forget_speaker читают его
// отсюда — по образцу module-level состояния compaction.ts, без обратной связи с
// оркестратором). ЛЮБАЯ ошибка идентификации гасится внутри (catch → null) — голосовой
// ход не должен зависеть от этой фичи.

import { store } from '../store';
import { computeUtteranceEmbedding, isModelAvailable, warmUp } from './embedder';
import {
  enrollSample,
  isGalleryEmpty,
  listSpeakers,
  matchEmbedding,
  removeSpeakerById,
  removeSpeakerByName,
  type SpeakerEntry,
} from './gallery';

export type { SpeakerEntry } from './gallery';
export { listSpeakers, removeSpeakerById, isModelAvailable };

export const SPEAKERS_CONFIG = {
  // Порог косинусного сходства для выбора имени говорящего.
  // Для ResNet34 на проверочных записях сходство одного голоса было от 0.63,
  // разных голосов — до 0.36. При замене модели порог нужно измерить заново.
  matchThreshold: 0.45,
  // Авто-подкрепление: матч с косинусом не ниже этого порога сам докидывает сэмпл в
  // центроид (галерея учится на каждом уверенном узнавании — реальный микрофон/комната/
  // интонации, свой голос уезжает от порога вверх). Планка высокая: ложное подкрепление
  // чужим голосом маловероятно (чужой в тесте — 0.35), а урон ограничен капом веса
  // центроида (см. gallery.enrollSample) и лечится forget + повторным энроллментом.
  reinforceThreshold: 0.6,
  // Кап длины аудио, уходящего в эмбеддинг: считаем по ПЕРВЫМ N секундам реплики.
  // Качество идентификации насыщается к ~8с речи, а стоимость инференса линейна по
  // кадрам (~25-40мс/с на CPU 2019 года) — без капа 30-секундный монолог стоил бы
  // ~секунду и мог вылезти из-под быстрого (локального) STT. Гейты длительности ниже
  // считаются по ПОЛНОЙ длине реплики — кап только на вход модели.
  maxEmbedSeconds: 8,
  // Реплики короче — не матчим (эмбеддинг с пары слов ненадёжен; VAD пропускает
  // блипы от ~0.3с — «ага» не должно вешать чужое имя).
  minMatchSeconds: 0.8,
  // Для энроллмента сэмпл нужен добротнее, чем для матча.
  minEnrollSeconds: 1.2,
  // Свежесть «последней голосовой реплики» для enroll_speaker: старше — не привязываем
  // (защита от привязки к голосу из давно ушедшего контекста).
  enrollMaxAgeMs: 5 * 60_000,
} as const;

/** Дефолт настройки — фича выключена (opt-in в Settings). */
export const DEFAULT_SPEAKER_ID_ENABLED = false;

/**
 * Метка «голос не узнан» — единый сентинел: identifyUtteranceSpeaker возвращает её
 * вместо имени, оркестратор по ней выбирает пер-ходовую заметку (known/unknown).
 */
export const UNKNOWN_SPEAKER_LABEL = 'Unknown voice';

export function isSpeakerIdEnabled(): boolean {
  return store.get('speakerIdEnabled') ?? DEFAULT_SPEAKER_ID_ENABLED;
}

export function setSpeakerIdEnabled(enabled: boolean): void {
  store.set('speakerIdEnabled', enabled);
  if (enabled) warmUpSpeakerEmbedder(); // сессия греется сразу, не на первой реплике
}

/**
 * Фоновый прогрев ONNX-сессии (см. embedder.warmUp), только при включённой фиче.
 * Fire-and-forget: ошибка (нет файла модели и т.п.) — warn, фича просто останется
 * ленивой. Зовётся на старте приложения (ipc/speakers) и при включении тогла.
 */
export function warmUpSpeakerEmbedder(): void {
  if (!isSpeakerIdEnabled()) return;
  void warmUp().catch((e) => console.warn('[Speakers] warm-up failed:', e));
}

// Эмбеддинг последней голосовой реплики — сырьё для enroll_speaker («привязать голос
// ТОЙ реплики к имени»). Живёт в памяти процесса, перезаписывается каждой голосовой
// репликой достаточной длины.
let lastVoice: { embedding: Float32Array; seconds: number; at: number } | null = null;

// Имя (в нижнем регистре), под которым последний сэмпл уже записан enroll_speaker'ом.
// Слабые модели зовут enroll дважды за ход с тем же именем: первый вызов потребляет
// сэмпл, второй без него получал ok:false, и в чате висел красный чип при сохранённом
// голосе. Повтор с ТЕМ ЖЕ именем отвечает «уже сохранено»; с другим — прежняя ошибка.
// Сбрасывается новой голосовой репликой вместе с перезаписью lastVoice.
let lastEnrolledKey: string | null = null;

/**
 * Забыть голос последней реплики (смена профиля): enroll_speaker в новом
 * профиле не должен привязать голос, услышанный ещё при прежнем.
 */
export function forgetLastVoice(): void {
  lastVoice = null;
  lastEnrolledKey = null;
}

/**
 * Результат идентификации говорящего: метка для контекста LLM + отложенное
 * авто-подкрепление галереи (есть только у уверенного матча достаточной длины).
 */
export interface SpeakerIdResult {
  /** Имя друга или UNKNOWN_SPEAKER_LABEL (галерея непуста, но голос не узнан). */
  label: string;
  /**
   * Отложенное авто-подкрепление центроида: уверенный матч докидывает сэмпл в
   * галерею — узнавание стабилизируется само, без просьб «скажи ещё раз».
   * Вызов отдан оркестратору и происходит ПОСЛЕ wake-word гейта:
   * идентификация считается параллельно STT (гейт ещё неизвестен), а кормить
   * галерею отсеянными репликами нельзя — это кросс-толк, сэмплы грязнее
   * (наложения речи, удалённость от микрофона). Внутри fire-and-forget:
   * запись доезжает в фоне, ход её миллисекунд не ждёт.
   */
  commitReinforce?: () => void;
}

/**
 * Определить говорящего в реплике. Возвращает SpeakerIdResult (метка + отложенное
 * подкрепление) или null (фича выключена / галерея пуста / реплика коротка / любая
 * ошибка — метки нет, поведение пайплайна как до фичи). Побочно запоминает
 * эмбеддинг для энроллмента. Зовётся из handleUtterance ПАРАЛЛЕЛЬНО transcribe()
 * — локальный CPU-инференс прячется под сетевым round-trip STT.
 */
export async function identifyUtteranceSpeaker(
  wavBytes: Uint8Array,
): Promise<SpeakerIdResult | null> {
  if (!isSpeakerIdEnabled()) return null;
  try {
    const { embedding, seconds } = await computeUtteranceEmbedding(
      wavBytes,
      SPEAKERS_CONFIG.maxEmbedSeconds,
    );
    if (seconds >= SPEAKERS_CONFIG.minEnrollSeconds) {
      lastVoice = { embedding, seconds, at: Date.now() };
      lastEnrolledKey = null;
    }
    if (seconds < SPEAKERS_CONFIG.minMatchSeconds) return null;
    if (await isGalleryEmpty()) return null; // некого узнавать — меток не ставим
    const best = await matchEmbedding(embedding);
    if (!best) return null;
    if (best.score >= SPEAKERS_CONFIG.matchThreshold) {
      console.log(`[Speakers] matched "${best.name}" (cos=${best.score.toFixed(3)})`);
      const reinforce =
        best.score >= SPEAKERS_CONFIG.reinforceThreshold &&
        seconds >= SPEAKERS_CONFIG.minEnrollSeconds;
      const commitReinforce = reinforce
        ? (): void => {
            void enrollSample(best.name, embedding)
              .then(({ entry }) =>
                console.log(`[Speakers] reinforced "${best.name}" (samples=${entry.samples})`),
              )
              .catch((e) => console.error('[Speakers] reinforce failed:', e));
          }
        : undefined;
      return { label: best.name, commitReinforce };
    }
    console.log(`[Speakers] unknown voice (best "${best.name}" cos=${best.score.toFixed(3)})`);
    return { label: UNKNOWN_SPEAKER_LABEL };
  } catch (e) {
    console.error('[Speakers] identify failed:', e);
    return null;
  }
}

/**
 * Привязать голос последней реплики к имени (инструмент enroll_speaker). Результат —
 * готовый tool-result для модели: ok + число сэмплов либо ok:false с человекочитаемой
 * причиной (модель перескажет её пользователю).
 */
export async function enrollLastVoice(
  name: string,
): Promise<
  | { ok: true; name: string; samples: number; created: boolean; note?: string }
  | { ok: false; error: string }
> {
  if (!isSpeakerIdEnabled()) {
    return { ok: false, error: 'Speaker recognition is turned off in Settings.' };
  }
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, error: 'Name is empty.' };
  if (!lastVoice) {
    // Повтор для того же имени после записи — ответ «уже сохранено», если запись
    // жива (её могли удалить forget_speaker'ом или в Settings — тогда обычная ошибка).
    const key = clean.toLowerCase();
    if (lastEnrolledKey === key) {
      const entry = (await listSpeakers()).find((s) => s.name.toLowerCase() === key);
      if (entry) {
        console.log(`[Speakers] repeat enroll "${entry.name}" — sample already saved`);
        return {
          ok: true,
          name: entry.name,
          samples: entry.samples,
          created: false,
          note: 'Already saved from the latest voice sample — no need to call again.',
        };
      }
    }
    return { ok: false, error: 'No recent voice message to take the voice from.' };
  }
  if (Date.now() - lastVoice.at > SPEAKERS_CONFIG.enrollMaxAgeMs) {
    return {
      ok: false,
      error: 'The last voice sample is too old — ask the person to say a few words first.',
    };
  }
  try {
    const { created, entry } = await enrollSample(clean, lastVoice.embedding);
    // Сэмпл потреблён: повторный enroll не должен молча привязать ТОТ ЖЕ голос к
    // другому имени — для нового имени пусть человек скажет что-то ещё.
    lastVoice = null;
    lastEnrolledKey = entry.name.toLowerCase();
    console.log(
      `[Speakers] enrolled "${entry.name}" (${created ? 'new' : 'updated'}, samples=${entry.samples})`,
    );
    return { ok: true, name: entry.name, samples: entry.samples, created };
  } catch (e) {
    console.error('[Speakers] enroll failed:', e);
    return { ok: false, error: 'Could not save the voice.' };
  }
}

/** Удалить голос по имени (инструмент forget_speaker). */
export async function forgetVoice(
  name: string,
): Promise<{ ok: true; removed: string } | { ok: false; error: string }> {
  const clean = name.trim();
  if (!clean) return { ok: false, error: 'Name is empty.' };
  const removed = await removeSpeakerByName(clean);
  return removed
    ? { ok: true, removed: clean }
    : { ok: false, error: `No saved voice named "${clean}".` };
}

/** Снимок для UI Settings (домен `speakers:`). */
export async function getSpeakersState(): Promise<{
  enabled: boolean;
  modelAvailable: boolean;
  speakers: SpeakerEntry[];
}> {
  return {
    enabled: isSpeakerIdEnabled(),
    modelAvailable: await isModelAvailable(),
    speakers: await listSpeakers(),
  };
}
