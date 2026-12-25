// ============================================
// TTS ADAPTER — ElevenLabs напрямую через Electron net.fetch (main)
// ============================================
// Прямые HTTP-запросы через net.fetch. Транспорт для обычного и потокового
// синтеза выбирается в elevenlabs.ts.
//
//   synthesizeElevenLabsNative   — one-shot (POST /v1/text-to-speech/{voice_id});
//   streamElevenLabsNativeHttp   — HTTP-стрим (POST .../{voice_id}/stream).
// Формат: pcm → output_format=pcm_24000 (16-bit signed LE mono @ 24kHz, ложится на
// audio-bus без decodeAudioData и стримится частями); mp3 → mp3_44100_128 (накопление).

import { net } from 'electron';
import { ELEVENLABS_BASE_URL, type ElevenLabsProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { consumeBodyLogged } from './stream-util';

// Частота pcm-вывода ElevenLabs. 24000 совпадает с дефолтом audio-bus.
const PCM_SAMPLE_RATE = 24000;

// One-shot: цельное аудио на запрос (speak()/блокирующий путь).
export async function synthesizeElevenLabsNative(
  provider: ElevenLabsProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const format = provider.format ?? 'pcm';
  const res = await postTts(provider, '', text, signal);
  const data = new Uint8Array(await res.arrayBuffer());
  return format === 'mp3'
    ? { data, format: 'mp3' }
    : { data, format: 'pcm', sampleRate: PCM_SAMPLE_RATE };
}

// HTTP-стрим: эндпоинт `/stream` отдаёт тело chunked по мере синтеза → читаем потоком
// и эмитим фрагменты по мере прихода (низкий TTFA). [LATENCY]-лог таймингов —
// как читать, см. consumeBodyLogged (диагностика chunked-стрима).
export async function streamElevenLabsNativeHttp(
  provider: ElevenLabsProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const format = provider.format ?? 'pcm';
  const t0 = Date.now();
  const res = await postTts(provider, '/stream', text, signal);
  await consumeBodyLogged(
    'elevenlabs',
    t0,
    res,
    format,
    PCM_SAMPLE_RATE,
    minChunkBytes,
    onFragment,
  );
}

// Общий POST к ElevenLabs TTS: `path` = '' (one-shot) или '/stream'. output_format
// в query (pcm_24000 / mp3_44100_128), заголовок `xi-api-key`, тело { text, model_id }.
async function postTts(
  provider: ElevenLabsProvider,
  path: '' | '/stream',
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const format = provider.format ?? 'pcm';
  const outputFormat = format === 'mp3' ? 'mp3_44100_128' : `pcm_${PCM_SAMPLE_RATE}`;
  const voiceId = encodeURIComponent(provider.voice ?? '');
  const url = `${ELEVENLABS_BASE_URL}/v1/text-to-speech/${voiceId}${path}?output_format=${outputFormat}`;

  const res = await net.fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': provider.apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      model_id: provider.model,
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ElevenLabs TTS ${res.status}: ${errText}`);
  }
  return res;
}
