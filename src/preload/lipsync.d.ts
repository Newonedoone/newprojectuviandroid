import type { SpeechKey } from './speech-audio';

export type LipReceiver = 'home' | 'companion' | null;

// Один кадр — aa, ih, ou, ee, oh при 50 Гц.
export interface LipBlock extends SpeechKey {
  segment: number;
  first: number;
  weights: Float32Array;
}
