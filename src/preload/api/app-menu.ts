import { ipcRenderer } from 'electron';

// Меню приложения (домен `appMenu:`) — зеркало
// src/main/ipc/app-menu.ts. Renderer окна Home присылает подписи пунктов на языке
// UI (main держит только английский фолбэк) — схема как у трея (api/tray.ts).

/** Подписи пунктов меню приложения (зеркало AppMenuLabels в main/app-menu.ts). */
export interface AppMenuLabels {
  about: string;
  services: string;
  hide: string;
  hideOthers: string;
  unhide: string;
  quit: string;
  edit: string;
  undo: string;
  redo: string;
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
  window: string;
  minimize: string;
  zoom: string;
  close: string;
  front: string;
  help: string;
  documentation: string;
}

export const appMenuApi = {
  /** Сообщить main подписи меню приложения (полный набор). Fire-and-forget. */
  setLabels: (labels: AppMenuLabels) => ipcRenderer.send('appMenu:setLabels', labels),
};

export type AppMenuApi = typeof appMenuApi;
