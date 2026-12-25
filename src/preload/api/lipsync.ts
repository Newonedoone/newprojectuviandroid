import { ipcRenderer } from 'electron';
import type { LipBlock, LipReceiver } from '../lipsync';

export const lipSyncApi = {
  receiver: (profile: string, receiver: LipReceiver) =>
    ipcRenderer.send('lipSync:receiver', profile, receiver),
  onBlock: (cb: (block: LipBlock | null) => void) => {
    const listener = (_event: unknown, block: LipBlock | null): void => cb(block);
    ipcRenderer.on('lipSync:block', listener);
    return () => ipcRenderer.removeListener('lipSync:block', listener);
  },
};

export type LipSyncApi = typeof lipSyncApi;
