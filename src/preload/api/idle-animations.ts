import { ipcRenderer } from 'electron';
import type { IdleCommand, IdleEntry, IdleEvent } from '../idle-animations';

function subscribe<T>(channel: string, cb: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T): void => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

export const idleAnimationsApi = {
  open: () => ipcRenderer.invoke('idle:open') as Promise<boolean>,
  list: () => ipcRenderer.invoke('idle:list') as Promise<IdleEntry[]>,
  read: (id: string, version: string) =>
    ipcRenderer.invoke('idle:read', id, version, false) as Promise<Uint8Array | null>,
  confirm: (id: string, version: string) =>
    ipcRenderer.invoke('idle:read', id, version, true) as Promise<boolean>,
  onChanged: (cb: (entries: IdleEntry[]) => void) => subscribe('idle:changed', cb),
  command: (command: IdleCommand) => ipcRenderer.send('idle:command', command),
  onCommand: (cb: (command: IdleCommand) => void) => subscribe('idle:command', cb),
  report: (event: IdleEvent) => ipcRenderer.send('idle:event', event),
  onEvent: (cb: (event: IdleEvent) => void) => subscribe('idle:event', cb),
};

export type IdleAnimationsApi = typeof idleAnimationsApi;
