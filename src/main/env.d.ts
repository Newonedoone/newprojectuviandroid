declare const __UVI_OPENANI__: boolean;
declare const __UVI_IDLE_ANIMATIONS__: boolean;
declare const __UVI_GA4__: { measurementId: string; apiSecret: string } | null;
declare const __UVI_DEV_UPDATE_FEED__: {
  provider: 'generic';
  url: string;
  useMultipleRangeRequest: boolean;
} | null;

// Импорт файла строкой (`import text from './file.svg?raw'`) в main: суффикс обрабатывает
// штатный плагин Vite `vite:asset` в любой сборке, но типы electron-vite/node его не объявляют
// (там только ?asset/?modulePath/…). Первое применение — логотип страницы OAuth-колбэка
// (`mcp/oauth-page.ts`).
declare module '*?raw' {
  const content: string;
  export default content;
}
