// ============================================
// TTS ADAPTER — OpenAI-совместимый /audio/speech (main)
// ============================================
// Порт прежнего ai/tts.ts: вызов /audio/speech через Electron `net.fetch`,
// модель/голос/формат — из переданного провайдера (диспетчер уже резолвил активный
// TTS-провайдер). Покрывает kind `openai-compatible` / `openrouter` / `local`.
// Частоту pcm объявляют в Content-Type (audio/pcm;rate=24000;...) — парсим с
// фолбэком на 24000.

import { net } from 'electron';
import { resolveApiKey, resolveBaseURL, type ProviderConfig } from '../../modules/types';
import { openRouterAttribution } from '../provider';
import type { TTSResult } from './index';
import { consumeBodyLogged } from './stream-util';

// provider — активный TTS-провайдер (диспетчер не маршрутизирует сюда elevenlabs:
// у того нет /audio/speech и свой заголовок авторизации).
export async function synthesizeOpenAI(
  provider: ProviderConfig,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const format = provider.format ?? 'pcm';
  const res = await net.fetch(`${resolveBaseURL(provider)}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resolveApiKey(provider)}`,
      'Content-Type': 'application/json',
      ...openRouterAttribution(provider),
    },
    body: JSON.stringify({
      model: provider.model,
      input: text,
      voice: provider.voice,
      response_format: format,
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`TTS ${res.status}: ${errText}`);
  }

  const data = new Uint8Array(await res.arrayBuffer());
  return { data, format, sampleRate: parseSampleRate(res.headers, 24000) };
}

// Читаем тело ответа /audio/speech по мере поступления. Для PCM выдаём
// фрагменты от minChunkBytes, для MP3 и WAV ждём полный ответ. Поступление
// данных от конкретного провайдера проверяем по меткам [TTS] в stream-util.ts.
export async function streamOpenAI(
  provider: ProviderConfig,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const format = provider.format ?? 'pcm';
  const t0 = Date.now(); // [LATENCY] диагностика chunked-стрима тела (лог ниже)
  const res = await net.fetch(`${resolveBaseURL(provider)}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resolveApiKey(provider)}`,
      'Content-Type': 'application/json',
      ...openRouterAttribution(provider),
    },
    body: JSON.stringify({
      model: provider.model,
      input: text,
      voice: provider.voice,
      response_format: format,
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`TTS ${res.status}: ${errText}`);
  }

  // [LATENCY] Диагностика chunked-стрима тела — как читать лог, см. consumeBodyLogged.
  await consumeBodyLogged(
    provider.kind,
    t0,
    res,
    format,
    parseSampleRate(res.headers, 24000),
    minChunkBytes,
    onFragment,
  );
}

// Вытащить `rate=NNNNN` из Content-Type вида "audio/pcm;rate=24000;channels=1".
function parseSampleRate(headers: Headers, fallback: number): number {
  const ct = headers.get('Content-Type') || '';
  const m = ct.match(/rate=(\d+)/);
  return m ? parseInt(m[1], 10) : fallback;
}
