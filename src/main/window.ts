import { shell, BrowserWindow, screen, nativeTheme } from 'electron';
import { join } from 'path';
import { is } from '@electron-toolkit/utils';
import { createThemedWindow, mapToNative } from './ipc/theme';
import { ThemePreference } from './store';
import { bindHomeWebContents, setHomeHiddenThrottlingHold } from './background-throttling';
import icon from '../../resources/icon.png?asset';

// Ссылка на главное окно (Home) — для трея (команды меню, Show UVI) и activate на
// macOS. С hide-to-tray окно живёт весь срок приложения: «✕» его прячет,
// а не уничтожает, поэтому одиночная ссылка корректна.
let mainWindow: BrowserWindow | null = null;
let readyToShow = false;

// Флаг настоящего выхода: ставится в before-quit (Quit из трея / Cmd+Q), после чего
// перехват close пропускает закрытие. До того «✕»/Cmd+W только прячут окно.
let quitting = false;

/** Пометить начало настоящего выхода (зовётся из before-quit в index.ts). */
export function markQuitting(): void {
  quitting = true;
}

/**
 * Снять пометку выхода — установка обновления отказала, не дойдя до quit (Linux deb:
 * Cancel в диалоге пароля pkexec, см. updater.ts). Без сброса следующий «✕» закрыл бы
 * окно вместо hide-to-tray. Из before-quit сюда не попадаем: настоящий выход необратим.
 */
export function unmarkQuitting(): void {
  quitting = false;
}

/** Главное окно (Home) или null, если ещё/уже не существует. */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** Показать главное окно из трея, дока или при повторном запуске. */
export function showMainWindow(): void {
  const win = getMainWindow();
  if (!win || !readyToShow || quitting) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export function createWindow(themePreference: ThemePreference): BrowserWindow {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: aw, height: ah } = primaryDisplay.workAreaSize;

  const MIN_W = 800;
  const MIN_H = 540;

  const TARGET_W = 1200;
  const TARGET_H = 800;

  const width = Math.max(MIN_W, Math.min(TARGET_W, Math.floor(aw * 0.9)));
  const height = Math.max(MIN_H, Math.min(TARGET_H, Math.floor(ah * 0.9)));

  nativeTheme.themeSource = mapToNative(themePreference);

  const win = createThemedWindow(50, {
    width,
    height,
    minWidth: MIN_W,
    minHeight: MIN_H,
    resizable: true,
    center: true,
    show: false,
    autoHideMenuBar: true,
    // Светофор macOS по центру шапки высотой 50px.
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 18, y: 19 } } : {}),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
    },
  });
  mainWindow = win;
  readyToShow = false;
  bindHomeWebContents(win.webContents);

  win.once('ready-to-show', () => {
    readyToShow = true;
    if (!quitting) win.show();
  });

  // hide-to-tray: «✕»/Cmd+W прячут окно вместо закрытия — renderer живёт,
  // микрофон/агент/насос компаньона работают фоном, управление — из трея. Настоящий
  // выход — Quit в трее / Cmd+Q: before-quit ставит markQuitting, и close проходит.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  // Спрятанное окно: снять фоновый троттлинг (VAD/таймеры/насос компаньона не должны
  // замирать) и сообщить renderer'у — тот ставит рендер аватара на паузу (с выключенным
  // троттлингом rAF в скрытом окне продолжает жечь GPU сам по себе). Показ — обратно.
  win.on('hide', () => {
    setHomeHiddenThrottlingHold(true);
    win.webContents.send('tray:visibility', { hidden: true });
  });
  win.on('show', () => {
    setHomeHiddenThrottlingHold(false);
    win.webContents.send('tray:visibility', { hidden: false });
  });

  // В релизе для диагностики используем workspace/logs, консоль окна помечается
  // тегом [renderer]. В dev DevTools по F12 открывает
  // optimizer.watchWindowShortcuts (index.ts), в проде он же блокирует
  // devtools-шорткаты, а View-меню с Toggle Developer Tools в прод-сборку не
  // попадает (app-menu.ts).

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: 'deny' };
  });

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}
