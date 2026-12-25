import { ipcMain } from 'electron';
import {
  isCharacterDocKey,
  readDoc,
  writeDoc,
  readAllDocs,
  type CharacterDocKey,
} from '../context';

// IPC контекстных документов агента (AGENTS.md / USER.md). main владеет файлами
// в userData/workspace/, renderer читает/пишет их только отсюда. Соглашение
// `domain:action`. Ключ документа валидируется на границе IPC.

export function registerCharacterHandlers(): void {
  ipcMain.handle('character:getDoc', (_event, key: unknown): Promise<string> => {
    if (!isCharacterDocKey(key)) return Promise.reject(new Error('Unknown document key'));
    return readDoc(key);
  });

  ipcMain.handle('character:setDoc', (_event, key: unknown, content: unknown): Promise<void> => {
    if (!isCharacterDocKey(key)) return Promise.reject(new Error('Unknown document key'));
    if (typeof content !== 'string') return Promise.reject(new Error('Content must be a string'));
    return writeDoc(key, content);
  });

  // Оба документа разом — renderer собирает из них системный промпт System 2.
  ipcMain.handle('character:getAll', (): Promise<Record<CharacterDocKey, string>> => readAllDocs());
}
