// ============================================
// TTS ADAPTER — Fish Audio (main)
// ============================================
// Отправляем JSON на /v1/tts с авторизацией Bearer. Модель указываем
// в заголовке model, ID голоса из каталога — в поле reference_id.
//
// Отдаём format=pcm + sample_rate=24000 (16-bit signed LE mono; допустимые
// частоты 8/16/24/32/44.1 кГц) — частота дефолта audio-bus → прогрессивное
// воспроизведение через PcmFragmenter, как у ElevenLabs/Deepgram (`format`
// провайдера форсится в 'pcm' при нормализации). Ответ — chunked-стрим
// аудио-байтов по мере синтеза; latency=balanced — их режим под стриминг.

import { net } from 'electron';
import { FISHAUDIO_BASE_URL, type FishAudioProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { consumeBodyLogged } from './stream-util';

// Частота PCM-вывода: 24000 — дефолт audio-bus (в перечне поддерживаемых у Fish).
const PCM_SAMPLE_RATE = 24000;

// Общий POST /v1/tts. Параметры фиксированы (см. шапку) — крутить нечего, кроме
// модели (заголовок) и голоса (reference_id) из конфига провайдера.
async function postTts(
  provider: FishAudioProvider,
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const res = await net.fetch(`${FISHAUDIO_BASE_URL}/v1/tts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      'Content-Type': 'application/json',
      model: provider.model,
    },
    body: JSON.stringify({
      text,
      reference_id: provider.voice,
      format: 'pcm',
      sample_rate: PCM_SAMPLE_RATE,
      latency: 'balanced',
    }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Fish Audio TTS ${res.status}: ${errText}`);
  }
  return res;
}

// One-shot (speak()/блокирующий путь): цельные PCM-байты.
export async function synthesizeFishAudio(
  provider: FishAudioProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const res = await postTts(provider, text, signal);
  const data = new Uint8Array(await res.arrayBuffer());
  return { data, format: 'pcm', sampleRate: PCM_SAMPLE_RATE };
}

// HTTP-стрим (стриминговая TtsSession): тело читаем прогрессивно, PCM-фрагменты
// уходят по мере синтеза. Тайминги — через consumeBodyLogged (тумблер TTS_STREAM_LOG).
export async function streamFishAudioHttp(
  provider: FishAudioProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const t0 = Date.now();
  const res = await postTts(provider, text, signal);
  await consumeBodyLogged('fishaudio', t0, res, 'pcm', PCM_SAMPLE_RATE, minChunkBytes, onFragment);
}
