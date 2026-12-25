// ============================================
// TTS ADAPTER — xAI Grok Voice (main)
// ============================================
// POST /v1/tts. Параметры передаются в
// JSON-теле — `{text, voice_id, language, output_format:{codec, sample_rate}}`.
// Эндпоинт MODEL-LESS (параметра model нет — `provider.model` пуст и не шлётся).
// Для многоязычного диалога передаём language: 'auto'. Ответ — байты аудио.
//
// REST выдаёт аудио порциями (в документации
// стрим заявлен только у WebSocket) — тело капает темпом синтеза (~2.5× реального
// времени), TTFB ~620-910мс; PCM = s16le (в доках битность не зафиксирована,
// подтверждено чистым звуком), голоса multilingual (русская речь ок). При
// проблемах с PCM у будущих голосов — Format провайдера переключается на wav/mp3
// (codec прокидывается из `format`, decodeAudioData-путь).

import { net } from 'electron';
import { XAI_BASE_URL, type XaiProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { consumeBodyLogged } from './stream-util';

// Частота PCM-вывода: 24000 — и дефолт /v1/tts, и дефолт audio-bus.
const PCM_SAMPLE_RATE = 24000;

// Лимит /v1/tts — 15 000 символов на запрос; кап защитный (чанки — предложения).
const MAX_TEXT_CHARS = 15_000;

// Дефолтный голос xAI — на случай пустого voice в конфиге (форма его требует).
const DEFAULT_VOICE = 'eve';

async function postTts(
  provider: XaiProvider,
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const format = provider.format ?? 'pcm';
  const res = await net.fetch(`${XAI_BASE_URL}/tts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: text.slice(0, MAX_TEXT_CHARS),
      voice_id: provider.voice || DEFAULT_VOICE,
      language: 'auto',
      // Наши TTSFormat-значения (pcm/mp3/wav) совпадают с именами codec xAI.
      output_format: { codec: format, sample_rate: PCM_SAMPLE_RATE },
    }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`xAI TTS ${res.status}: ${errText}`);
  }
  return res;
}

// One-shot (speak()/блокирующий путь): цельные байты в формате провайдера.
export async function synthesizeXai(
  provider: XaiProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const format = provider.format ?? 'pcm';
  const res = await postTts(provider, text, signal);
  const data = new Uint8Array(await res.arrayBuffer());
  return format === 'pcm' ? { data, format, sampleRate: PCM_SAMPLE_RATE } : { data, format };
}

// HTTP-стрим (стриминговая TtsSession): для pcm — прогрессивные фрагменты (если
// сервер стримит), mp3/wav consumeBody копит целиком по построению.
export async function streamXaiHttp(
  provider: XaiProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const format = provider.format ?? 'pcm';
  const t0 = Date.now();
  const res = await postTts(provider, text, signal);
  await consumeBodyLogged('xai', t0, res, format, PCM_SAMPLE_RATE, minChunkBytes, onFragment);
}
