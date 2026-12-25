import { ipcRenderer } from 'electron';

// Фокус на уровне приложения (зеркало src/main/ipc/app-focus.ts, домен
// `appFocus:`): «в фокусе хоть одно окно приложения». Потребитель — окно Home
// (useAvatarStore → engine.setExternalFocusHold): аватар не роняет FPS, пока
// пользователь печатает в окне чата/approval. События main шлёт адресно окну
// Home; get — догон стартового значения при загрузке/перезагрузке renderer'а.
export const appFocusApi = {
  get: () => ipcRenderer.invoke('appFocus:get') as Promise<boolean>,
  onChanged: (cb: (focused: boolean) => void) => {
    const listener = (_e: unknown, focused: boolean): void => cb(focused);
    ipcRenderer.on('appFocus:changed', listener);
    return () => ipcRenderer.removeListener('appFocus:changed', listener);
  },
};

export type AppFocusApi = typeof appFocusApi;
