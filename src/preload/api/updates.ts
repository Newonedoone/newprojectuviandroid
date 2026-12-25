import { ipcRenderer, type IpcRendererEvent } from 'electron';

// Автообновление (домен `updates:`) — зеркало src/main/ipc/updates.ts + событие
// updates:changed из main/updater.ts (шлётся адресно окну Home).

export type UpdatesStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdatesState {
  status: UpdatesStatus;
  /** Версия обновления (для downloaded/available); null, пока не известна. */
  version: string | null;
}

export const updatesApi = {
  /** Снимок состояния автообновления (догон при загрузке окна). */
  getState: (): Promise<UpdatesState> => ipcRenderer.invoke('updates:getState'),

  /** Установить скачанное обновление сейчас (перезапуск приложения). */
  installNow: (): Promise<void> => ipcRenderer.invoke('updates:installNow'),

  /** Подписка на изменения состояния; возвращает отписку. */
  onChanged: (callback: (state: UpdatesState) => void) => {
    const listener = (_event: IpcRendererEvent, state: UpdatesState): void => callback(state);
    ipcRenderer.on('updates:changed', listener);
    return () => {
      ipcRenderer.removeListener('updates:changed', listener);
    };
  },
};

export type UpdatesApi = typeof updatesApi;
