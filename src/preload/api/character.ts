import { ipcRenderer } from 'electron';

// Контекстные документы агента (AGENTS.md / USER.md / MEMORY.md). main владеет
// файлами в userData/workspace/, renderer читает/пишет их только через эти каналы.
// `memory` — долговременная память агента: правит и агент (remember/
// recall), и пользователь (страница Character → Memory).
export type CharacterDocKey = 'agent' | 'user' | 'memory';

export const characterApi = {
  getDoc: (key: CharacterDocKey) => ipcRenderer.invoke('character:getDoc', key) as Promise<string>,
  setDoc: (key: CharacterDocKey, content: string) =>
    ipcRenderer.invoke('character:setDoc', key, content) as Promise<void>,
  getAll: () => ipcRenderer.invoke('character:getAll') as Promise<Record<CharacterDocKey, string>>,
};

export type CharacterApi = typeof characterApi;
