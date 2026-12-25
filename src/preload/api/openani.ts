import { ipcRenderer } from 'electron';
import type { BodyBlock, BodyFailure, BodyReceiver } from '../openani';

export const openAniApi = {
  receiver: (profileId: string, receiver: BodyReceiver, retry = false) =>
    ipcRenderer.send('openAni:receiver', profileId, receiver, retry),
  onFailure: (cb: (reason: BodyFailure | null) => void) => {
    const listener = (_event: unknown, reason: BodyFailure | null): void => cb(reason);
    ipcRenderer.on('openAni:failure', listener);
    return () => ipcRenderer.removeListener('openAni:failure', listener);
  },
  onBlock: (cb: (block: BodyBlock | null) => void) => {
    const listener = (_event: unknown, block: BodyBlock | null): void => cb(block);
    ipcRenderer.on('openAni:block', listener);
    return () => ipcRenderer.removeListener('openAni:block', listener);
  },
};
export type OpenAniApi = typeof openAniApi;
