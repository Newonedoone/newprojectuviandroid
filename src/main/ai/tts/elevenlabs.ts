// ============================================
// TTS ADAPTER — ElevenLabs: селектор транспорта (main)
// ============================================
// Константа ELEVENLABS_TRANSPORT выбирает реализацию для обоих режимов синтеза.
// По умолчанию используем net.fetch, поскольку в замерах первый звук приходил
// раньше. SDK оставлен для сравнения на том же интерфейсе.

import { type ElevenLabsProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { synthesizeElevenLabsNative, streamElevenLabsNativeHttp } from './elevenlabs-native';
import { synthesizeElevenLabsSdk, streamElevenLabsSdkHttp } from './elevenlabs-sdk';

// Активный транспорт ElevenLabs. 'native' (по умолчанию) | 'sdk'.
const ELEVENLABS_TRANSPORT: 'native' | 'sdk' = 'native';

// One-shot (speak()/блокирующий путь).
export function synthesizeElevenLabs(
  provider: ElevenLabsProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  return ELEVENLABS_TRANSPORT === 'sdk'
    ? synthesizeElevenLabsSdk(provider, text, signal)
    : synthesizeElevenLabsNative(provider, text, signal);
}

// HTTP-стрим (стриминговая TtsSession).
export function streamElevenLabsHttp(
  provider: ElevenLabsProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  return ELEVENLABS_TRANSPORT === 'sdk'
    ? streamElevenLabsSdkHttp(provider, text, signal, onFragment, minChunkBytes)
    : streamElevenLabsNativeHttp(provider, text, signal, onFragment, minChunkBytes);
}
