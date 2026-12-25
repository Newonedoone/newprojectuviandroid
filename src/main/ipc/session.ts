import { ipcMain } from 'electron';
import { isAvatarInteraction } from '../../preload/avatar-interaction';
import { interactionFact } from '../agent/interaction';
import {
  listSessions,
  readSession,
  appendMessage,
  appendSummary,
  renameSession,
  deleteSession,
  type AppendMessage,
  type AppendSummary,
} from '../sessions';

// IPC сессий общения с агентом. main владеет файлами в sessions/ профиля,
// renderer работает с ними только отсюда. Соглашение `domain:action`. Входные
// данные валидируются на границе.

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

// Валидация дозаписи: user/assistant/tool. content — всегда строка (для tool —
// пустая); tool-поля (toolCalls/name/toolCallId/result) проверяем мягко по форме.
function isAppendPayload(value: unknown): value is AppendMessage {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.role !== 'user' && v.role !== 'assistant' && v.role !== 'tool') return false;
  if (typeof v.content !== 'string') return false;
  if (v.via === 'interaction') {
    return (
      v.role === 'user' &&
      isAvatarInteraction(v.interaction) &&
      v.content === interactionFact(v.interaction) &&
      v.source === undefined &&
      v.toolCalls === undefined &&
      v.toolCallId === undefined &&
      v.type === undefined
    );
  }
  if (v.interaction !== undefined || (v.via !== undefined && v.via !== 'text' && v.via !== 'voice'))
    return false;
  if (v.toolCalls !== undefined && !Array.isArray(v.toolCalls)) return false;
  if (v.name !== undefined && typeof v.name !== 'string') return false;
  if (v.toolCallId !== undefined && typeof v.toolCallId !== 'string') return false;
  return true;
}

// Валидация чекпойнта-резюме: type:"summary" + непустой текст; метаданные
// (coversThroughTs/replaces/model) — мягко по форме.
function isAppendSummaryPayload(value: unknown): value is AppendSummary {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.type !== 'summary') return false;
  if (typeof v.summary !== 'string' || v.summary.length === 0) return false;
  if (v.coversThroughTs !== undefined && typeof v.coversThroughTs !== 'string') return false;
  if (v.replaces !== undefined && typeof v.replaces !== 'number') return false;
  if (v.model !== undefined && typeof v.model !== 'string') return false;
  return true;
}

export function registerSessionHandlers(): void {
  ipcMain.handle('session:list', () => listSessions());

  ipcMain.handle('session:read', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid session id'));
    return readSession(id);
  });

  ipcMain.handle('session:append', (_event, id: unknown, message: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid session id'));
    if (!isAppendPayload(message)) return Promise.reject(new Error('Invalid message payload'));
    return appendMessage(id, message);
  });

  ipcMain.handle('session:appendSummary', (_event, id: unknown, summary: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid session id'));
    if (!isAppendSummaryPayload(summary)) {
      return Promise.reject(new Error('Invalid summary payload'));
    }
    return appendSummary(id, summary);
  });

  ipcMain.handle('session:rename', (_event, id: unknown, title: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid session id'));
    if (typeof title !== 'string') return Promise.reject(new Error('Title must be a string'));
    return renameSession(id, title);
  });

  ipcMain.handle('session:delete', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid session id'));
    return deleteSession(id);
  });
}
