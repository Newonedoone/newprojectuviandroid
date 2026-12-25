import { app } from 'electron';

export const singleInstanceEnabled = process.platform === 'win32' || process.platform === 'linux';

// Этот модуль загружается первым. Даже до whenReady некоторые импорты
// открывают config.json и profiles.json. Второй процесс успевает
// уведомить первый через second-instance и завершается до открытия хранилищ.
if (singleInstanceEnabled && !app.requestSingleInstanceLock()) {
  app.exit(0);
}
