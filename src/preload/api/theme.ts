import { ipcRenderer } from 'electron';

// Тема (light/dark/auto). Источник истины — цветовая схема Mantine в renderer;
// сюда уходит сохранение выбора и запрос текущего «тёмного» состояния.
export const themeApi = {
  setPreference: (pref: 'light' | 'dark' | 'auto') =>
    ipcRenderer.invoke('theme:setPreference', pref) as Promise<void>,
  isDark: () => ipcRenderer.invoke('theme:isDark') as Promise<boolean>,
};

// Тип = форма реализации (DRY): index.d.ts мапит его на window.electronTheme.
export type ThemeApi = typeof themeApi;
