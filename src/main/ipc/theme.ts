import { ipcMain, nativeTheme, BrowserWindow } from 'electron';
import { store, ThemePreference } from '../store';

// Фон окна ДО первой отрисовки renderer (анти-«мигание» при старте/смене темы).
// Значения = фоны body кастомной темы renderer (src/renderer/src/theme.ts:
// тёмный — dark.7, это #1a1a1e; светлый — body из
// cssVariablesResolver) — при смене палитры обновлять синхронно.
export const WINDOW_BACKGROUND_DARK = '#1a1a1e';
export const WINDOW_BACKGROUND_LIGHT = '#fbfbfb';

// Заливка кастомного хэдера/тайтлбара (= override AppShell в theme.ts: тёмная —
// dark-8, светлая — body) и цвет глифов системных кнопок Windows и Linux
// (= основной текст темы). При смене палитры обновлять синхронно с theme.ts.
export const HEADER_BACKGROUND_DARK = '#151319';
export const HEADER_BACKGROUND_LIGHT = '#fbfbfb';
export const HEADER_SYMBOL_DARK = '#f0eff1';
export const HEADER_SYMBOL_LIGHT = '#2e2e34';

function getTitleBarOverlay(dark: boolean, height: number): Electron.TitleBarOverlay {
  return {
    color: dark ? HEADER_BACKGROUND_DARK : HEADER_BACKGROUND_LIGHT,
    symbolColor: dark ? HEADER_SYMBOL_DARK : HEADER_SYMBOL_LIGHT,
    height,
  };
}

// В Linux штатная рамка может оставаться светлой при тёмной теме Uvi.
// У Home системные кнопки лежат в AppShell, у чата и подтверждения — в WindowTitleBar.
// Прозрачный компаньон создаётся отдельно и при смене темы сохраняет прозрачность.
export function createThemedWindow(
  height: 50 | 28,
  options: Electron.BrowserWindowConstructorOptions,
): BrowserWindow {
  const overlay = process.platform === 'win32' || process.platform === 'linux';
  const dark = nativeTheme.shouldUseDarkColors;
  const win = new BrowserWindow({
    ...options,
    backgroundColor: dark ? WINDOW_BACKGROUND_DARK : WINDOW_BACKGROUND_LIGHT,
    titleBarStyle: 'hidden',
    ...(overlay ? { titleBarOverlay: getTitleBarOverlay(dark, height) } : {}),
  });
  const update = (): void => {
    if (win.isDestroyed()) return;
    const dark = nativeTheme.shouldUseDarkColors;
    win.setBackgroundColor(dark ? WINDOW_BACKGROUND_DARK : WINDOW_BACKGROUND_LIGHT);
    if (overlay) win.setTitleBarOverlay(getTitleBarOverlay(dark, height));
  };
  nativeTheme.on('updated', update);
  win.once('closed', () => nativeTheme.off('updated', update));
  return win;
}

export function getThemePreference(): ThemePreference {
  return store.get('themePreference') ?? 'dark';
}

export function mapToNative(source: ThemePreference): 'light' | 'dark' | 'system' {
  if (source === 'auto') return 'system';
  return source;
}

export function registerThemeHandlers(): void {
  // IPC для темы: renderer сообщает выбор, main сохраняет и обновляет вид
  ipcMain.handle('theme:setPreference', (_event, pref: ThemePreference) => {
    store.set('themePreference', pref);
    nativeTheme.themeSource = mapToNative(pref);
  });

  // опционально — чтобы renderer мог понять, тёмная ли сейчас effective тема
  ipcMain.handle('theme:isDark', () => {
    return nativeTheme.shouldUseDarkColors;
  });
}
