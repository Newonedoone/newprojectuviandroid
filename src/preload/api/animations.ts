import { ipcRenderer } from 'electron';

// Домен `animations:` — VRMA-клипы аватара. Push из main
// (`animations:play|stop`) приходит всем подписанным окнам (Home и компаньон);
// окно отвечает ack'ом со своим статусом. Подписчик на стороне renderer —
// `lib/animation-client.ts` (единственный потребитель этого API).

export interface AnimationPlayPayload {
  requestId: string;
  /** Имя анимации — ключ кэша распарсенных клипов в движке. */
  name: string;
  bytes: Uint8Array;
  /** Опциональное mp3-сопровождение клипа — играет параллельно, глушится с концом клипа. */
  music?: Uint8Array;
  /** Повтор клипа: число кругов (≥2) или 'loop' — без конца. Нет ⇒ один проход. */
  repeat?: number | 'loop';
}

export interface AnimationStopPayload {
  requestId: string;
}

/** Статусы ответа окна (зеркало типа в src/main/ipc/animations.ts). */
export type AnimationAckStatus = 'playing' | 'hidden' | 'error' | 'stopped' | 'none';

export const animationsApi = {
  /** Объявить окно целью для анимаций (broadcast идёт только подписанным). */
  attach: () => ipcRenderer.invoke('animations:attach') as Promise<void>,
  ack: (requestId: string, status: AnimationAckStatus, error?: string) =>
    ipcRenderer.send('animations:ack', { requestId, status, error }),
  onPlay: (cb: (payload: AnimationPlayPayload) => void) => {
    const listener = (_e: unknown, payload: AnimationPlayPayload): void => cb(payload);
    ipcRenderer.on('animations:play', listener);
    return () => ipcRenderer.removeListener('animations:play', listener);
  },
  onStop: (cb: (payload: AnimationStopPayload) => void) => {
    const listener = (_e: unknown, payload: AnimationStopPayload): void => cb(payload);
    ipcRenderer.on('animations:stop', listener);
    return () => ipcRenderer.removeListener('animations:stop', listener);
  },
};

export type AnimationsApi = typeof animationsApi;
