import { ipcRenderer } from 'electron';
import type { SessionEntry, SessionMeta } from './session';
import type { ModuleAvailability, ToolCallStatus } from './agent';

// Отдельное окно текстового чата (зеркало src/main/ipc/chat-window.ts,
// домен `chatWindow:`). Часть методов зовёт окно Home (open/pushState/onCommand/
// onOpenChanged — насос кадров и исполнение команд), часть — само окно чата
// (getState/onState/sendCommand). Типы кадра/команд определены ЗДЕСЬ (единый
// источник для обеих сторон renderer'а; main их не валидирует — приватный канал).

/** Чип вызова инструмента текущего хода (зеркало ToolCallInfo в agent-client). */
export interface ChatWindowToolCall {
  id: string;
  name: string;
  label: string;
  status: ToolCallStatus;
}

/**
 * Полный кадр состояния чата (Home → окно чата). Патчи — Partial от него: Home
 * шлёт только изменившиеся поля, main мержит их в кэш полного кадра.
 */
export interface ChatWindowFrame {
  /** Активная сквозная сессия (null — диалог ещё не начат). */
  sessionId: string | null;
  /** Записи открытой сессии (сообщения + чекпойнты-резюме) — как currentEntries в Home. */
  entries: SessionEntry[];
  /** Список истории (саммари сессий, свежие сверху) — Drawer переключения сессий. */
  sessions: SessionMeta[];
  /** Ждём ответ агента (индикатор «печатает»). */
  awaitingReply: boolean;
  /** Во время хода нельзя сменить сессию. При автоответе ввод остаётся доступен. */
  busy: boolean;
  reacting: boolean;
  /** Глобальный Mute озвучки (тогл в шапке окна). */
  muted: boolean;
  /** Живой черновик стримящегося ответа (null — черновика нет). */
  streamingText: string | null;
  /** Вызовы инструментов текущего хода (чипы tool-call). */
  toolCalls: ChatWindowToolCall[];
  /** Доступность TTS-модуля — для перехватчика на снятии Mute (гейт как в ChatPage). */
  tts: ModuleAvailability;
}

export type ChatWindowPatch = Partial<ChatWindowFrame>;

/** Команда окна чата, исполняемая в Home штатными экшенами сторов. */
export type ChatWindowCommand =
  // attachments — id вложений из agent:pickAttachments: стэш живёт в
  // main и глобален, поэтому id из окна чата валидны и при отправке через Home.
  | { type: 'sendText'; text: string; attachments?: string[] }
  | { type: 'cancel' }
  | { type: 'typing'; active: boolean }
  | { type: 'draft'; active: boolean }
  | { type: 'setMuted'; muted: boolean }
  | { type: 'newSession' }
  | { type: 'openSession'; id: string };

export const chatWindowApi = {
  // --- сторона Home ---
  open: () => ipcRenderer.invoke('chatWindow:open') as Promise<void>,
  // Для рестарта насоса кадров при перезагрузке renderer'а Home (dev/HMR).
  isOpen: () => ipcRenderer.invoke('chatWindow:isOpen') as Promise<boolean>,
  // Патч состояния (только изменившиеся поля). Fire-and-forget, main кэширует мерж.
  pushState: (patch: ChatWindowPatch) => ipcRenderer.send('chatWindow:state', patch),
  onCommand: (cb: (command: ChatWindowCommand) => void) => {
    const listener = (_e: unknown, command: ChatWindowCommand): void => cb(command);
    ipcRenderer.on('chatWindow:command', listener);
    return () => ipcRenderer.removeListener('chatWindow:command', listener);
  },
  onOpenChanged: (cb: (open: boolean) => void) => {
    const listener = (_e: unknown, open: boolean): void => cb(open);
    ipcRenderer.on('chatWindow:openChanged', listener);
    return () => ipcRenderer.removeListener('chatWindow:openChanged', listener);
  },
  // --- сторона окна чата ---
  // Полный кадр при загрузке (стартовые патчи Home уходят до готовности окна).
  getState: () => ipcRenderer.invoke('chatWindow:getState') as Promise<ChatWindowFrame | null>,
  onState: (cb: (patch: ChatWindowPatch) => void) => {
    const listener = (_e: unknown, patch: ChatWindowPatch): void => cb(patch);
    ipcRenderer.on('chatWindow:state', listener);
    return () => ipcRenderer.removeListener('chatWindow:state', listener);
  },
  sendCommand: (command: ChatWindowCommand) => ipcRenderer.send('chatWindow:command', command),
};

export type ChatWindowApi = typeof chatWindowApi;
