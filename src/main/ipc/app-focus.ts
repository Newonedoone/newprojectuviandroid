import { app, ipcMain, BrowserWindow } from 'electron';
import { getMainWindow } from '../window';

// Когда пользователь печатает в чате или подтверждает действие, Home
// теряет фокус, но аватар должен продолжать двигаться с обычной частотой.
// Сводим browser-window-focus и browser-window-blur к одному признаку
// «в фокусе есть окно приложения». По appFocus:changed хранилище
// useAvatarStore вызывает engine.setExternalFocusHold. При переходе
// в другое приложение снова действует ограничение unfocusedFPS.
//
// Дебаунс blur: при переключении между нашими окнами blur старого и focus
// нового приходят встык — мгновенный false дал бы бессмысленный тротлёный
// кадр и лишний IPC. Ждём BLUR_DEBOUNCE_MS; пришедший focus отменяет
// отложенный blur.

const BLUR_DEBOUNCE_MS = 120;

let appFocused = false;
let blurTimer: NodeJS.Timeout | null = null;

function setFocused(value: boolean): void {
  if (value === appFocused) return;
  appFocused = value;
  getMainWindow()?.webContents.send('appFocus:changed', value);
}

export function registerAppFocusHandlers(): void {
  // Стартовое значение для догона (окно Home запрашивает при загрузке; на
  // момент регистрации окон ещё нет — первый focus придёт событием ниже).
  appFocused = BrowserWindow.getFocusedWindow() !== null;

  app.on('browser-window-focus', () => {
    if (blurTimer) {
      clearTimeout(blurTimer);
      blurTimer = null;
    }
    setFocused(true);
  });

  app.on('browser-window-blur', () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      blurTimer = null;
      setFocused(false);
    }, BLUR_DEBOUNCE_MS);
  });

  ipcMain.handle('appFocus:get', () => appFocused);
}
