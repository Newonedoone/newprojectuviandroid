import { ipcMain } from 'electron';
import { getUpdatesState, installUpdateNow } from '../updater';

// Автообновление (домен `updates:`). Команды тонкие:
// состояние живёт в updater.ts, пуш изменений — событием updates:changed
// (шлёт setState апдейтера адресно окну Home).

export function registerUpdatesHandlers(): void {
  /** Снимок состояния для догона при загрузке окна. */
  ipcMain.handle('updates:getState', () => getUpdatesState());

  /** Установить скачанное обновление сейчас (перезапуск). No-op, если не скачано. */
  ipcMain.handle('updates:installNow', () => {
    installUpdateNow();
  });
}
