// ============================================
// TTS ADAPTER — ElevenLabs через официальный SDK (main)
// ============================================
// Вариант на @elevenlabs/elevenlabs-js для сравнения с прямыми запросами.
// Выбор задаёт ELEVENLABS_TRANSPORT в elevenlabs.ts. При ошибке автоматического
// перехода между реализациями нет.
//
// Формат: pcm → pcm_24000 (16-bit signed LE mono @ 24kHz); mp3 → mp3_44100_128.

import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { type ElevenLabsProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { consumeStream, readAllStream } from './stream-util';

// Частота pcm-вывода ElevenLabs. 24000 совпадает с дефолтом audio-bus.
const PCM_SAMPLE_RATE = 24000;

// Кэш клиента по ключу (ключ — единственное, что влияет на клиент; модель/голос/формат
// передаются per-call). Пересоздаём только при смене ключа.
let cached: { apiKey: string; client: ElevenLabsClient } | null = null;
function getClient(apiKey: string): ElevenLabsClient {
  if (cached?.apiKey === apiKey) return cached.client;
  const client = new ElevenLabsClient({ apiKey });
  cached = { apiKey, client };
  return client;
}

// output_format по формату провайдера.
function outputFormat(provider: ElevenLabsProvider): 'pcm_24000' | 'mp3_44100_128' {
  return (provider.format ?? 'pcm') === 'mp3' ? 'mp3_44100_128' : `pcm_${PCM_SAMPLE_RATE}`;
}

// One-shot: цельное аудио на запрос (speak()/блокирующий путь).
export async function synthesizeElevenLabsSdk(
  provider: ElevenLabsProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const format = provider.format ?? 'pcm';
  const body = await getClient(provider.apiKey).textToSpeech.convert(
    provider.voice ?? '',
    { text, modelId: provider.model, outputFormat: outputFormat(provider) },
    { abortSignal: signal },
  );
  const data = await readAllStream(body);
  return format === 'mp3'
    ? { data, format: 'mp3' }
    : { data, format: 'pcm', sampleRate: PCM_SAMPLE_RATE };
}

// HTTP-стрим: тело отдаётся chunked по мере синтеза → эмитим фрагменты по мере
// прихода (низкий TTFA). minChunkBytes — порог микро-буфера pcm.
export async function streamElevenLabsSdkHttp(
  provider: ElevenLabsProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const format = provider.format ?? 'pcm';
  const body = await getClient(provider.apiKey).textToSpeech.stream(
    provider.voice ?? '',
    { text, modelId: provider.model, outputFormat: outputFormat(provider) },
    { abortSignal: signal },
  );
  await consumeStream(body, format, PCM_SAMPLE_RATE, minChunkBytes, onFragment);
}
