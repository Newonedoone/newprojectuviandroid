// ============================================
// TTS ADAPTER — Deepgram Aura (main)
// ============================================
// В POST /v1/speak передаём модель и параметры звука в строке запроса,
// в JSON-теле только {text}. Заголовок авторизации имеет вид Token <key>.
// Модель определяет голос, отдельного параметра voice нет.
//
// Отдаём всегда linear16 + container=none + 24000 Гц = сырой PCM s16le mono на
// частоте дефолта audio-bus → прогрессивное воспроизведение через PcmFragmenter,
// как у ElevenLabs (`format` провайдера форсится в 'pcm' при нормализации).
// REST-эндпоинт стримит тело chunked по мере синтеза (SDK читают его потоком).

import { net } from 'electron';
import { DEEPGRAM_BASE_URL, type DeepgramProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { consumeBodyLogged } from './stream-util';

// Частота PCM-вывода: 24000 — и дефолт /v1/speak, и дефолт audio-bus.
const PCM_SAMPLE_RATE = 24000;

// Лимит /v1/speak — 2000 символов на запрос. Наши чанки — предложения (много
// короче), кап чисто защитный: обрезка хвоста лучше, чем 400 на весь чанк.
const MAX_TEXT_CHARS = 2000;

// Общий POST /v1/speak. Параметры фиксированы (см. шапку) — крутить нечего,
// кроме модели-голоса из конфига провайдера.
async function postSpeak(
  provider: DeepgramProvider,
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const params = new URLSearchParams({
    model: provider.model,
    encoding: 'linear16',
    container: 'none',
    sample_rate: String(PCM_SAMPLE_RATE),
  });
  const res = await net.fetch(`${DEEPGRAM_BASE_URL}/v1/speak?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${provider.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: text.slice(0, MAX_TEXT_CHARS) }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Deepgram TTS ${res.status}: ${errText}`);
  }
  return res;
}

// One-shot (speak()/блокирующий путь): цельные PCM-байты.
export async function synthesizeDeepgram(
  provider: DeepgramProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const res = await postSpeak(provider, text, signal);
  const data = new Uint8Array(await res.arrayBuffer());
  return { data, format: 'pcm', sampleRate: PCM_SAMPLE_RATE };
}

// HTTP-стрим (стриминговая TtsSession): тело читаем прогрессивно, PCM-фрагменты
// уходят по мере синтеза. Тайминги — через consumeBodyLogged (тумблер TTS_STREAM_LOG).
export async function streamDeepgramHttp(
  provider: DeepgramProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const t0 = Date.now();
  const res = await postSpeak(provider, text, signal);
  await consumeBodyLogged('deepgram', t0, res, 'pcm', PCM_SAMPLE_RATE, minChunkBytes, onFragment);
}
