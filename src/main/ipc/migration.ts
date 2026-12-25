import { ipcMain } from 'electron';
import { getMigrationState, quitAndInstallMigration, startMigrationDownload } from '../migration';

// Состояние перехода на новую подпись macOS хранится в migration.ts. Изменения передаются
// событием migration:changed (адресно окну Home). В обычных релизах
// (MIGRATION_DMG_URL = null) getState отдаёт armed:false — UI молчит.

export function registerMigrationHandlers(): void {
  /** Снимок состояния для догона при загрузке окна. */
  ipcMain.handle('migration:getState', () => getMigrationState());

  /** Кнопка Download — скачать dmg нового поколения (fire-and-forget, прогресс событиями). */
  ipcMain.handle('migration:download', () => {
    void startMigrationDownload();
  });

  /** Кнопка «Install» — настоящий выход + монтирование dmg. */
  ipcMain.handle('migration:install', () => {
    quitAndInstallMigration();
  });
}
