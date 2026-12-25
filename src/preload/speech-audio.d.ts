// Метки только синтезированной речи. Время в секундах по AudioContext Home.
// Отсчёты каждого источника принадлежат полуинтервалу [0, length).
export interface SpeechKey {
  turnId: number;
  playEpoch: number;
}

export interface SpeechPlan extends SpeechKey {
  type: 'plan';
  index: number;
  segment: number;
  when: number;
  duration: number;
  rate: number;
  length: number;
}

// position может быть отрицательной до старта и больше duration на выходе.
// Начало и длительность относятся ко всему непрерывному сегменту.
export interface SpeechPosition extends SpeechKey {
  type: 'position';
  segment: number;
  position: number;
  duration: number;
  running: boolean;
  device: boolean;
}

export type SpeechMessage =
  | SpeechPlan
  | SpeechPosition
  | (SpeechKey & { type: 'decoded'; index: number; offset: number; samples: Float32Array })
  | (SpeechKey & { type: 'end' | 'abort' });
