// ============================================
// SPEAKER EMBEDDER — эмбеддинг голоса через onnxruntime-node
// ============================================
// Превращает реплику (WAV с микрофона) в 256-мерный голосовой отпечаток моделью
// WeSpeaker ResNet34 (VoxCeleb, LM-файнтюн). Изначально стояла CAM++ (в 4 раза
// дешевле по FLOPs) — заменена после живой калибровки: вне домена обучения (не-
// английская речь) CAM++ разваливается (same-пары до −0.1, cross до 0.83 — «узнаёт
// через раз»), ResNet34 держит зазор (same ≥0.63, cross ≤0.36 на том же наборе).
// Рантайм — НАТИВНЫЙ onnxruntime-node в main: `session.run()` асинхронный и считает
// в собственном тредпуле ORT, event loop main-процесса не блокируется (wasm-вариант
// блокировал бы IPC всего приложения на время инференса — потому не он). Инференс
// «рывками» — один прогон на реплику, в тишине ноль нагрузки; треды ORT ограничены
// (см. SESSION_OPTIONS), чтобы разовый прогон не съедал все ядра.
//
// Модель бандлится в установщик: resources/speaker/ → extraResources → в проде
// process.resourcesPath/speaker (резолв как у дефолтных аватаров). Сессия ленивая:
// грузится при первом обращении (фича выключена → модель не грузится вовсе).

import { access } from 'node:fs/promises';
import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import { getBundledResourcesDir } from '../paths';
import { computeFbank, decodeWavPcm16, FBANK_CONFIG } from './fbank';

/**
 * Имя файла модели в resources/speaker. ВАЖНО: оно же — версия пространства
 * эмбеддингов в галерее (gallery.ts пишет его в speakers.json и инвалидирует записи
 * при смене — эмбеддинги разных моделей несравнимы, даже одинаковой размерности).
 */
export const MODEL_FILE = 'resnet34-voxceleb-lm.onnx';

// Тредпул ORT для одного прогона на реплику: 2 intra-треда достаточно (инференс
// прячется под сетевой STT), больше — лишние пики CPU на фоне рендера аватара.
const SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  intraOpNumThreads: 2,
  interOpNumThreads: 1,
};

function modelPath(): string {
  return join(getBundledResourcesDir(), 'speaker', MODEL_FILE);
}

/** Файл модели на месте? (битая/урезанная установка → фича честно недоступна в UI). */
export async function isModelAvailable(): Promise<boolean> {
  try {
    await access(modelPath());
    return true;
  } catch {
    return false;
  }
}

let sessionPromise: Promise<ort.InferenceSession> | null = null;

// Ленивая инициализация сессии (один раз на процесс). При ошибке загрузки промис
// сбрасывается — следующий вызов попробует снова (например, файл появился).
function getSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    const created: Promise<ort.InferenceSession> = ort.InferenceSession.create(
      modelPath(),
      SESSION_OPTIONS,
    ).catch((e) => {
      if (sessionPromise === created) sessionPromise = null;
      throw e;
    });
    sessionPromise = created;
  }
  return sessionPromise;
}

/**
 * Прогреть сессию заранее (создание графа из 26.5 МБ модели — сотни мс): без прогрева
 * эта цена платится ленивой загрузкой на ПЕРВОЙ реплике и может разово вылезти из-под
 * сетевого STT. Зовётся на старте приложения и при включении тогла (speakers/index).
 */
export async function warmUp(): Promise<void> {
  if (!(await isModelAvailable())) return;
  await getSession();
}

/**
 * Эмбеддинг реплики: WAV-байты → fbank(80) → CMN → ResNet34 → L2-нормированный вектор.
 * Возвращает также длительность (секунды, ПОЛНОЙ реплики — для гейтов «слишком коротко»
 * у вызывающего). maxSeconds — кап входа модели (SPEAKERS_CONFIG.maxEmbedSeconds):
 * эмбеддинг считается по первым N секундам, длительность капом не искажается.
 * Бросает при недоступной модели/кривом WAV — вызывающий (speakers/index) оборачивает
 * в catch, ход агента от этого не зависит.
 */
export async function computeUtteranceEmbedding(
  wavBytes: Uint8Array,
  maxSeconds?: number,
): Promise<{ embedding: Float32Array; seconds: number }> {
  const { samples, sampleRate } = decodeWavPcm16(wavBytes);
  if (sampleRate !== FBANK_CONFIG.sampleRate) {
    // Штатно невозможно (VAD всегда отдаёт 16кГц) — честная ошибка вместо тихого мусора.
    throw new Error(`unexpected sample rate ${sampleRate} (want ${FBANK_CONFIG.sampleRate})`);
  }
  const seconds = samples.length / sampleRate;

  // Кап длины: инференс линеен по кадрам, а качество идентификации насыщается — длинный
  // монолог целиком не нужен. subarray — вид на тот же буфер, без копии.
  const capSamples = maxSeconds ? Math.floor(maxSeconds * sampleRate) : samples.length;
  const audio = samples.length > capSamples ? samples.subarray(0, capSamples) : samples;

  const { feats, frames } = computeFbank(audio);
  if (frames === 0) throw new Error('utterance too short for fbank');

  // CMN — вычитание среднего по времени per-размерность (как WeSpeaker infer_onnx.py).
  const bins = FBANK_CONFIG.numBins;
  for (let b = 0; b < bins; b++) {
    let mean = 0;
    for (let f = 0; f < frames; f++) mean += feats[f * bins + b];
    mean /= frames;
    for (let f = 0; f < frames; f++) feats[f * bins + b] -= mean;
  }

  const session = await getSession();
  const input = new ort.Tensor('float32', feats, [1, frames, bins]);
  // Имена входа/выхода читаем из модели (feats/embs у WeSpeaker) — не хардкодим.
  const results = await session.run({ [session.inputNames[0]]: input });
  const out = results[session.outputNames[0]].data as Float32Array;

  // L2-нормализация: дальше везде косинус = скалярное произведение.
  let norm = 0;
  for (let i = 0; i < out.length; i++) norm += out[i] * out[i];
  norm = Math.sqrt(norm) || 1;
  const embedding = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) embedding[i] = out[i] / norm;
  return { embedding, seconds };
}
