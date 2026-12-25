import type { SpeechKey } from './speech-audio';

export type BodyReceiver = 'home' | 'companion' | null;
export type BodyFailure = 'load' | 'compute' | 'stopped';

// 12 исходных поз по 427 float32 (XYZ, WXYZ), 30 Гц. first — индекс
// первой позы относительно начала непрерывного сегмента озвучки.
export interface BodyPoses {
  poses: Float32Array;
  anchor: Float32Array;
  rest: Float32Array;
  origin: Float32Array;
}

export interface BodyBlock extends SpeechKey, BodyPoses {
  segment: number;
  first: number;
  // Последняя граница PCM в кадрах. До завершения синтеза неизвестна.
  end: number | null;
}
