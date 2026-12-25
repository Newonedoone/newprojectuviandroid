// ============================================
// TTS — диспетчер адаптеров по kind активного провайдера (main)
// ============================================
// Для провайдеров со своим протоколом выбираем адаптер по kind.
// Остальные используют общий путь /audio/speech. Для воспроизведения
// отправляем в renderer байты Uint8Array, формат и частоту PCM.
//
//   'pcm' — сырые 16-bit signed LE mono сэмплы (частота — sampleRate).
//   'mp3' — сжатый; шина декодирует через decodeAudioData.
//   'wav' — контейнер RIFF (Groq отдаёт только его); шина декодирует тем же
//           decodeAudioData, копим тело целиком (частичный RIFF не декодится).
//
// synthesizeSpeech возвращает весь звук одной фразы. createTtsSession
// принимает фразы по мере генерации и выдаёт звук в порядке поступления текста.

import { requireProvider } from '../provider';
import type { TTSFormat } from '../../modules/types';
import { synthesizeOpenAI, streamOpenAI } from './openai';
import { synthesizeElevenLabs, streamElevenLabsHttp } from './elevenlabs';
import { synthesizeDeepgram, streamDeepgramHttp } from './deepgram';
import { synthesizeXai, streamXaiHttp } from './xai';
import { synthesizeAlibaba, streamAlibabaSse } from './alibaba';
import { synthesizeFishAudio, streamFishAudioHttp } from './fishaudio';
import { synthesizeGemini, streamGeminiSse } from './gemini';
import {
  makeTtsSession,
  type ChunkProducer,
  type TtsSession,
  type TtsSessionOpts,
} from './session';

export type { TtsSession, TtsSessionOpts } from './session';

/** Результат синтеза для IPC: байты + формат + частота. */
export interface TTSResult {
  data: Uint8Array;
  format: TTSFormat;
  sampleRate?: number;
}

// text → { data: Uint8Array, format, sampleRate }. Бросает на HTTP-ошибке. Адаптер
// выбирается по kind активного TTS-провайдера. signal (опц.) — отмена хода
// (Stop/barge-in): обрывает синтез на лету.
export async function synthesizeSpeech(text: string, signal?: AbortSignal): Promise<TTSResult> {
  const provider = requireProvider('tts');
  if (provider.kind === 'elevenlabs') {
    return synthesizeElevenLabs(provider, text, signal);
  }
  if (provider.kind === 'deepgram') {
    // Deepgram: свой wire (/v1/speak, Token, параметры в query) — см. deepgram.ts.
    return synthesizeDeepgram(provider, text, signal);
  }
  if (provider.kind === 'xai') {
    // xAI: свой wire (/v1/tts, JSON-тело, model-less) — см. xai.ts.
    return synthesizeXai(provider, text, signal);
  }
  if (provider.kind === 'alibaba') {
    // Alibaba: свой wire (нативный DashScope, SSE base64-PCM) — см. alibaba.ts.
    return synthesizeAlibaba(provider, text, signal);
  }
  if (provider.kind === 'fishaudio') {
    // Fish Audio: свой wire (/v1/tts, модель заголовком, reference_id) — см. fishaudio.ts.
    return synthesizeFishAudio(provider, text, signal);
  }
  if (provider.kind === 'gemini') {
    // Gemini: свой wire (Interactions API, SSE base64-PCM) — см. gemini.ts.
    return synthesizeGemini(provider, text, signal);
  }
  if (provider.kind === 'groq') {
    // Groq: OpenAI-совместимый /audio/speech; format у провайдера всегда 'wav'
    // (форсится при нормализации — Groq другого не отдаёт).
    return synthesizeOpenAI(provider, text, signal);
  }
  return synthesizeOpenAI(provider, text, signal);
}

// Запрашиваем провайдера при синтезе каждой фразы. Если TTS недоступен,
// сессия сообщает об ошибке через onError. Транспорт ElevenLabs выбирает
// elevenlabs.ts для обоих способов синтеза.
export function createTtsSession(opts: TtsSessionOpts): TtsSession {
  const produce: ChunkProducer = (text, signal, onFragment) => {
    const provider = requireProvider('tts');
    if (provider.kind === 'elevenlabs') {
      return streamElevenLabsHttp(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'deepgram') {
      // Deepgram: REST /v1/speak стримит chunked — прогрессивный PCM-путь.
      return streamDeepgramHttp(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'xai') {
      // Для PCM передаём фрагменты по мере поступления данных от xAI.
      return streamXaiHttp(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'alibaba') {
      // Alibaba: SSE base64-PCM по мере синтеза — прогрессивный PCM.
      return streamAlibabaSse(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'fishaudio') {
      // При TTS_STREAM_LOG видны задержка первого фрагмента и общий объём аудио.
      return streamFishAudioHttp(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'gemini') {
      // Gemini: SSE base64-PCM Interactions API — прогрессивный PCM.
      return streamGeminiSse(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    if (provider.kind === 'groq') {
      // Groq: тот же openai-стрим; wav копится целиком в consumeBody (не-pcm ветка).
      return streamOpenAI(provider, text, signal, onFragment, opts.minChunkBytes);
    }
    return streamOpenAI(provider, text, signal, onFragment, opts.minChunkBytes);
  };
  return makeTtsSession(produce, opts);
}
