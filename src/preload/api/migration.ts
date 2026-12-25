import { ipcRenderer, type IpcRendererEvent } from 'electron';

// Миграционный мостик смены подписи macOS (домен `migration:`) —
// зеркало src/main/ipc/migration.ts + событие migration:changed из main/migration.ts.

export type MigrationPhase = 'offer' | 'downloading' | 'ready';

export interface MigrationState {
  /** true только в миграционном релизе на macOS — иначе UI-плашка не рендерится. */
  armed: boolean;
  phase: MigrationPhase;
  /** Прогресс скачивания 0–100 (для phase 'downloading'). */
  progress: number;
}

export const migrationApi = {
  /** Снимок состояния мостика (догон при загрузке окна). */
  getState: (): Promise<MigrationState> => ipcRenderer.invoke('migration:getState'),

  /** Кнопка Download — скачать dmg нового поколения (прогресс придёт событиями). */
  download: (): Promise<void> => ipcRenderer.invoke('migration:download'),

  /** Кнопка «Install» — смонтировать dmg и по-настоящему выйти. */
  install: (): Promise<void> => ipcRenderer.invoke('migration:install'),

  /** Подписка на изменения состояния; возвращает отписку. */
  onChanged: (callback: (state: MigrationState) => void) => {
    const listener = (_event: IpcRendererEvent, state: MigrationState): void => callback(state);
    ipcRenderer.on('migration:changed', listener);
    return () => {
      ipcRenderer.removeListener('migration:changed', listener);
    };
  },
};

export type MigrationApi = typeof migrationApi;
