import { ipcRenderer } from 'electron';
import type { AvatarCommand, AvatarInput, SeatProbe } from '../avatar-interaction';

// Режим компаньона (отдельное прозрачное окно с аватаром). Часть методов зовёт
// окно Home (start/stop/pushAudioFrame/onClosed/хоткей), часть — само
// окно-компаньон (onAudioFrame/notifyReady).
export interface CompanionFrameSize {
  width: number;
  height: number;
}

/** Отрезки силуэта в DIP. В каждой четвёрке правая и нижняя границы не включаются. */
export interface CompanionRegion extends CompanionFrameSize {
  id: number;
  spans: Uint16Array;
}

/** Локальная точка и размер контента в DIP в момент замера main. */
export interface CompanionCursor {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Время замера для сравнения задержек X11 на Live Lubuntu. */
  at?: number;
}

export interface CompanionAudioFrame {
  timeDomain: Uint8Array | null;
  isSpeaking: boolean;
  isRealAudio: boolean;
  busy: boolean;
  attention: 'voice' | 'chat' | 'none';
}

/**
 * Кадр субтитров Home → компаньон: текст + стиль одним
 * сообщением — настройки применяются к открытому окну реактивно и бесплатно.
 */
export interface CompanionSubtitleFrame {
  /** Markdown-текст субтитров (живой стрим или последняя реплика); null — скрыть. */
  text: string | null;
  /** Идёт плавное скрытие (CSS-фейд перед очисткой текста). */
  hiding: boolean;
  /** Размер шрифта, px. */
  fontSize: number;
  /** Цвет шрифта, hex `#rrggbb`. */
  color: string;
}

/**
 * Настройки окна-компаньона (зеркало CompanionWindowOptions в
 * main/ipc/companion.ts): сквозные клики, ресайз мышью, уголки по углам
 * окна и запомненный масштаб относительно кадра с Home (1 — размер кадра,
 * сбрасывать нечего).
 */
export interface CompanionWindowOptions {
  clickThrough: boolean;
  resizable: boolean;
  showCorners: boolean;
  interactionReplies: boolean;
  scale: number;
}

export type CompanionModelState = 'ready' | 'paused' | 'error';

export const companionApi = {
  // --- сторона Home ---
  start: (size: CompanionFrameSize) =>
    ipcRenderer.invoke('companion:start', size) as Promise<boolean>,
  stop: () => ipcRenderer.invoke('companion:stop') as Promise<void>,
  pushAudioFrame: (frame: CompanionAudioFrame) => ipcRenderer.send('companion:audioFrame', frame),
  // Прокид субтитров: событийный, по изменению текста/стиля.
  pushSubtitle: (frame: CompanionSubtitleFrame) => ipcRenderer.send('companion:subtitle', frame),
  onClosed: (cb: () => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('companion:closed', listener);
    return () => ipcRenderer.removeListener('companion:closed', listener);
  },
  onReady: (cb: (state: CompanionModelState) => void) => {
    const listener = (_e: unknown, state: CompanionModelState): void => cb(state);
    ipcRenderer.on('companion:ready', listener);
    return () => ipcRenderer.removeListener('companion:ready', listener);
  },
  // --- «клик насквозь» (окно игнорирует мышь; применяется реактивно к запущенному окну;
  // текущее значение — поле clickThrough настроек окна ниже) ---
  setClickThrough: (enabled: boolean) =>
    ipcRenderer.invoke('companion:setClickThrough', enabled) as Promise<void>,
  // --- ресайз, уголки, запомненный масштаб (реактивно; модалка на Home + контекстное
  // меню компаньона, сквозные клики — ещё и трей; изменения из любого источника
  // приходят событием всем окнам) ---
  getWindowOptions: () =>
    ipcRenderer.invoke('companion:getWindowOptions') as Promise<CompanionWindowOptions>,
  setResizable: (enabled: boolean) =>
    ipcRenderer.invoke('companion:setResizable', enabled) as Promise<void>,
  setShowCorners: (enabled: boolean) =>
    ipcRenderer.invoke('companion:setShowCorners', enabled) as Promise<void>,
  setInteractionReplies: (enabled: boolean) =>
    ipcRenderer.invoke('companion:setInteractionReplies', enabled) as Promise<void>,
  resetScale: () => ipcRenderer.invoke('companion:resetScale') as Promise<void>,
  onWindowOptionsChanged: (cb: (options: CompanionWindowOptions) => void) => {
    const listener = (_e: unknown, options: CompanionWindowOptions): void => cb(options);
    ipcRenderer.on('companion:windowOptionsChanged', listener);
    return () => ipcRenderer.removeListener('companion:windowOptionsChanged', listener);
  },
  // --- глобальный хоткей one-shot разговора ---
  getHotkey: () => ipcRenderer.invoke('companion:getHotkey') as Promise<string>,
  setHotkey: (accel: string) =>
    ipcRenderer.invoke('companion:setHotkey', accel) as Promise<{ ok: boolean }>,
  // На время записи комбинации в модалке снять/вернуть глобальный шорткат, иначе
  // текущая комбинация перехватывается ОС и не доходит до модалки.
  pauseHotkey: () => ipcRenderer.invoke('companion:pauseHotkey') as Promise<void>,
  resumeHotkey: () => ipcRenderer.invoke('companion:resumeHotkey') as Promise<void>,
  onHotkey: (cb: () => void) => {
    const listener = (): void => cb();
    ipcRenderer.on('companion:hotkey', listener);
    return () => ipcRenderer.removeListener('companion:hotkey', listener);
  },
  // --- сторона окна-компаньона ---
  input: (input: AvatarInput) => ipcRenderer.send('companion:input', input),
  reportSeatProbe: (point: SeatProbe | null) => ipcRenderer.send('companion:seatProbe', point),
  onInput: (cb: (command: AvatarCommand) => void) => {
    const listener = (_event: unknown, command: AvatarCommand): void => cb(command);
    ipcRenderer.on('companion:input', listener);
    return () => ipcRenderer.removeListener('companion:input', listener);
  },
  onCursor: (cb: (cursor: CompanionCursor | null) => void) => {
    const listener = (_e: unknown, cursor: CompanionCursor | null): void => cb(cursor);
    ipcRenderer.on('companion:cursor', listener);
    return () => ipcRenderer.removeListener('companion:cursor', listener);
  },
  reportCursorHit: (id: number, hit: boolean) => ipcRenderer.send('companion:cursorHit', id, hit),
  onRegionRequest: (cb: (id: number | null) => void) => {
    const listener = (_event: unknown, id: number | null): void => cb(id);
    ipcRenderer.on('companion:regionRequest', listener);
    return () => ipcRenderer.removeListener('companion:regionRequest', listener);
  },
  reportRegion: (region: CompanionRegion) => ipcRenderer.send('companion:region', region),
  onSubtitleInsets: (cb: (insets: number[]) => void) => {
    const listener = (_e: unknown, insets: number[]): void => cb(insets);
    ipcRenderer.on('companion:subtitleInsets', listener);
    ipcRenderer.send('companion:watchSubtitleInsets', true);
    return () => {
      ipcRenderer.removeListener('companion:subtitleInsets', listener);
      ipcRenderer.send('companion:watchSubtitleInsets', false);
    };
  },
  // Последний кадр субтитров (стартовые пуши Home уходят до готовности окна).
  getSubtitle: () =>
    ipcRenderer.invoke('companion:getSubtitle') as Promise<CompanionSubtitleFrame | null>,
  notifyReady: (success: boolean) =>
    ipcRenderer.invoke('companion:ready', success) as Promise<void>,
  onAudioFrame: (cb: (frame: CompanionAudioFrame) => void) => {
    const listener = (_e: unknown, frame: CompanionAudioFrame): void => cb(frame);
    ipcRenderer.on('companion:audioFrame', listener);
    return () => ipcRenderer.removeListener('companion:audioFrame', listener);
  },
  onSubtitle: (cb: (frame: CompanionSubtitleFrame) => void) => {
    const listener = (_e: unknown, frame: CompanionSubtitleFrame): void => cb(frame);
    ipcRenderer.on('companion:subtitle', listener);
    return () => ipcRenderer.removeListener('companion:subtitle', listener);
  },
};

export type CompanionApi = typeof companionApi;
