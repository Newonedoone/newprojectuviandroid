import { ipcRenderer } from 'electron';
import type { AvatarInteraction } from '../avatar-interaction';

// Сессии общения с агентом. main владеет файлами в sessions/ профиля, renderer
// работает с ними только через эти каналы. Типы зеркалят src/main/sessions/.
export type SessionRole = 'user' | 'assistant' | 'tool';
export type MessageVia = 'text' | 'voice' | 'interaction';

/** Вызов инструмента в assistant-сообщении. */
export interface SessionToolCall {
  id: string;
  name: string;
  args: unknown;
}

export interface SessionMessage {
  role: SessionRole;
  content: string;
  ts: string;
  via?: MessageVia;
  interaction?: AvatarInteraction;
  /** Метка внешнего канала (watcher): 'Telegram'/'Discord' — бейдж в History. */
  source?: string;
  /** assistant: инструменты, вызванные в этом сообщении. */
  toolCalls?: SessionToolCall[];
  /** tool: имя инструмента. */
  name?: string;
  /** tool: id вызова, на который отвечает результат. */
  toolCallId?: string;
  /** tool: JSON-результат выполнения. */
  result?: unknown;
}

/** Полезная нагрузка дозаписи (без проставляемого ts). */
export type AppendMessage = Omit<SessionMessage, 'ts'>;

/** Чекпойнт-резюме компакции. Зеркалит SessionSummary в main. */
export interface SessionSummary {
  type: 'summary';
  ts: string;
  summary: string;
  coversThroughTs?: string;
  replaces?: number;
  model?: string;
}

/** Полезная нагрузка дозаписи чекпойнта-резюме (без проставляемого ts). */
export type AppendSummary = Omit<SessionSummary, 'ts'>;

/** Одна запись лога сессии: сообщение либо чекпойнт-резюме (для рендера в ChatPage). */
export type SessionEntry = SessionMessage | SessionSummary;

export interface SessionMeta {
  titleInteraction?: AvatarInteraction;
  lastInteraction?: AvatarInteraction;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  lastMessage: string;
  messageCount: number;
}

export const sessionApi = {
  list: () => ipcRenderer.invoke('session:list') as Promise<SessionMeta[]>,
  read: (id: string) =>
    ipcRenderer.invoke('session:read', id) as Promise<{
      meta: SessionMeta;
      entries: SessionEntry[];
    } | null>,
  append: (id: string, message: AppendMessage) =>
    ipcRenderer.invoke('session:append', id, message) as Promise<SessionMeta>,
  appendSummary: (id: string, summary: AppendSummary) =>
    ipcRenderer.invoke('session:appendSummary', id, summary) as Promise<void>,
  rename: (id: string, title: string) =>
    ipcRenderer.invoke('session:rename', id, title) as Promise<SessionMeta | null>,
  delete: (id: string) => ipcRenderer.invoke('session:delete', id) as Promise<void>,
};

export type SessionApi = typeof sessionApi;
