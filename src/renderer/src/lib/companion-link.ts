// ============================================
// COMPANION LINK — прокид аудио и субтитров Home → окно-компаньон
// ============================================
// Окно-компаньон — отдельный renderer-процесс и не имеет доступа к аудио-шине
// (она, как и System 2/TTS, живёт в окне Home). Чтобы аватар-компаньон делал
// липсинк и реагировал на речь, пока пользователь говорит через ControlBar на
// Home, эта шина покадрово гонит снимок состояния аудио-шины в main, а тот
// ретранслирует его окну-компаньону (см. ipc/companion.ts).
//
// Вторая труба — субтитры: компаньон не подписан на
// agent:event (инертный AgentClient), поэтому текст стрима/последней реплики и
// стиль оверлея гонит Home тем же маршрутом (companion:subtitle). В отличие от
// аудио — событийно (zustand subscribe), не по таймеру: текст меняется редко
// (флаш стрима ~80 мс) относительно аудио-кадров.
//
// Запускается, пока активен режим компаньона (useCompanionStore), и
// останавливается при выходе из него.

import { audioBusProvider } from './audio-bus';
import { isConversationBusy, useAssistantStore } from '@renderer/store/useAssistantStore';
import { useSubtitlesStore } from '@renderer/store/useSubtitlesStore';

// ~30 fps достаточно для плавного липсинка; снимок дёшев (≤256 байт time-domain).
const FRAME_INTERVAL_MS = 33;

let timer: ReturnType<typeof setInterval> | null = null;

// Последний отправленный набор флагов — чтобы в тишине слать кадр только при их
// изменении (конец речи, смена «внимания»), а не молотить IPC 30 раз/сек впустую.
type SentFlags = Omit<Parameters<typeof window.electronCompanion.pushAudioFrame>[0], 'timeDomain'>;
const IDLE_FLAGS: SentFlags = {
  isSpeaking: false,
  isRealAudio: false,
  busy: false,
  attention: 'none',
};
let lastSent: SentFlags = { ...IDLE_FLAGS };

function pushFrame(): void {
  const isSpeaking = audioBusProvider.isSpeaking();
  const isRealAudio = audioBusProvider.isRealAudio();
  const attention = audioBusProvider.getUserAttention();
  const busy = isConversationBusy();

  const flagsChanged =
    isSpeaking !== lastSent.isSpeaking ||
    isRealAudio !== lastSent.isRealAudio ||
    busy !== lastSent.busy ||
    attention !== lastSent.attention;

  // Пока аватар говорит — шлём непрерывно (липсинк/фейк челюсти нужны покадрово).
  // В тишине — только при изменении флагов (конец речи закрывает рот, смена
  // attention запускает/гасит реакцию «слушаю»), иначе пропускаем тик целиком.
  if (!isSpeaking && !flagsChanged) return;

  // Тяжёлый time-domain буфер нужен только во время речи; иначе null (компаньон
  // в тишине всё равно не липсинкует). getTimeDomainData отдаёт переиспользуемый
  // буфер — копируем, чтобы IPC не сериализовал его поверх следующего кадра.
  const td = isSpeaking ? audioBusProvider.getTimeDomainData() : null;
  window.electronCompanion.pushAudioFrame({
    timeDomain: td ? td.slice() : null,
    isSpeaking,
    isRealAudio,
    busy,
    attention,
  });

  lastSent = { isSpeaking, isRealAudio, busy, attention };
}

/** Начать прокид аудио компаньону (idempotent). */
export function startCompanionAudioPump(): void {
  if (timer) return;
  // Сброс: первый же тик дошлёт текущее состояние, если оно не «тишина».
  lastSent = { ...IDLE_FLAGS };
  timer = setInterval(pushFrame, FRAME_INTERVAL_MS);
}

/** Остановить прокид аудио. */
export function stopCompanionAudioPump(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

// ============================================
// Прокид субтитров
// ============================================

// Тип кадра выводим из API на window (единый источник — preload/api/companion.ts).
type SubtitleFrame = Parameters<typeof window.electronCompanion.pushSubtitle>[0];

let subtitleUnsubscribers: Array<() => void> = [];
// Последний отправленный кадр — сторы дёргаются чаще, чем меняется видимое
// (useAssistantStore эмитит и статусы/микрофон); шлём только реальные изменения.
let lastSubtitleFrame: SubtitleFrame | null = null;

// Снимок текущего состояния субтитров — та же логика сборки, что у HomeSubtitles
// (стрим приоритетнее реплики, фейд только у реплики, гейт свитчера настроек).
function computeSubtitleFrame(): SubtitleFrame {
  const { streamingText } = useAssistantStore.getState();
  const { settings, reply, hiding } = useSubtitlesStore.getState();
  return {
    text: settings.enabled ? (streamingText ?? reply) : null,
    hiding: settings.enabled && !streamingText ? hiding : false,
    fontSize: settings.fontSize,
    color: settings.color,
  };
}

function pushSubtitleFrame(): void {
  const frame = computeSubtitleFrame();
  const prev = lastSubtitleFrame;
  if (
    prev &&
    prev.text === frame.text &&
    prev.hiding === frame.hiding &&
    prev.fontSize === frame.fontSize &&
    prev.color === frame.color
  ) {
    return;
  }
  lastSubtitleFrame = frame;
  window.electronCompanion.pushSubtitle(frame);
}

/** Начать прокид субтитров компаньону (idempotent); сразу шлёт текущее состояние. */
export function startCompanionSubtitlePump(): void {
  if (subtitleUnsubscribers.length > 0) return;
  lastSubtitleFrame = null;
  pushSubtitleFrame(); // компаньон мог открыться посреди ответа — не ждём изменения
  subtitleUnsubscribers = [
    useAssistantStore.subscribe(pushSubtitleFrame),
    useSubtitlesStore.subscribe(pushSubtitleFrame),
  ];
}

/** Остановить прокид субтитров. */
export function stopCompanionSubtitlePump(): void {
  subtitleUnsubscribers.forEach((unsub) => unsub());
  subtitleUnsubscribers = [];
  lastSubtitleFrame = null;
}
