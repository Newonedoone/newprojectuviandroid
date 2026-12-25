// В окнах нет файловых путей. Версия — SHA-256 содержимого.
export interface IdleEntry {
  id: string;
  version: string;
  weight: number;
  cooldownSec: readonly [number, number];
  requiresLookAt: boolean;
}

export type IdleCommand =
  | { type: 'play'; token: string; id: string; version: string }
  | { type: 'cancel'; token: string };

export type IdleEvent =
  | { type: 'availability'; blocked: boolean; lookAt: boolean }
  | { type: 'started' | 'ended' | 'failed'; token: string };
