// ============================================
// Контекстный слой агента (рабочая папка + документы)
// ============================================
// Документы AGENTS.md, USER.md и MEMORY.md лежат в папке активного профиля.
// Main читает их при подготовке контекста. Окно редактора обращается
// к тем же документам через IPC character:*.

import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { getProfileDir } from '../profiles/registry';
import { DEFAULT_AGENTS_MD, DEFAULT_MEMORY_MD, DEFAULT_USER_MD } from './templates';

// Ключи контекстных документов (стабильный API IPC; не зависят от имён файлов).
// `agent`/`user` редактирует только пользователь и они идут в системный промпт
// (buildSystemPrompt). `memory` (MEMORY.md) — долговременная память:
// её дописывает агент (инструменты remember/recall) и правит пользователь на
// странице Character → Memory; в промпт она НЕ попадает (только по recall).
export type CharacterDocKey = 'agent' | 'user' | 'memory';

interface DocSpec {
  fileName: string;
  template: string;
}

const DOCS: Record<CharacterDocKey, DocSpec> = {
  agent: { fileName: 'AGENTS.md', template: DEFAULT_AGENTS_MD },
  user: { fileName: 'USER.md', template: DEFAULT_USER_MD },
  memory: { fileName: 'MEMORY.md', template: DEFAULT_MEMORY_MD },
};

export function isCharacterDocKey(value: unknown): value is CharacterDocKey {
  return value === 'agent' || value === 'user' || value === 'memory';
}

function docPath(key: CharacterDocKey, dir: string = getProfileDir()): string {
  return join(dir, DOCS[key].fileName);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Записать дефолтные шаблоны отсутствующих документов профиля (по умолчанию —
 * активного). Существующие файлы НЕ трогаем — правки пользователя сохраняются между
 * запусками. Зовётся при старте приложения.
 */
export async function seedProfileDocs(dir: string = getProfileDir()): Promise<void> {
  await mkdir(dir, { recursive: true });
  await Promise.all(
    (Object.keys(DOCS) as CharacterDocKey[]).map(async (key) => {
      const path = docPath(key, dir);
      if (!(await fileExists(path))) {
        await writeFile(path, DOCS[key].template, 'utf8');
      }
    }),
  );
}

/**
 * Прочитать документ. Если файла нет (например, пользователь удалил вручную) —
 * возвращаем шаблон, чтобы UI и системный промпт никогда не оставались пустыми.
 */
export async function readDoc(key: CharacterDocKey): Promise<string> {
  try {
    return await readFile(docPath(key), 'utf8');
  } catch {
    return DOCS[key].template;
  }
}

/** Записать документ (папка гарантированно существует — на случай гонок со стартом). */
export async function writeDoc(key: CharacterDocKey, content: string): Promise<void> {
  const dir = getProfileDir();
  await mkdir(dir, { recursive: true });
  await writeFile(docPath(key, dir), content, 'utf8');
}

/**
 * Прочитать все контекстные документы разом. Системный промпт собирается только из
 * `agent`+`user` (см. buildSystemPrompt) — `memory` сюда входит для полноты/IPC
 * `character:getAll`, но в промпт НЕ идёт (память подтягивается только по recall).
 */
export async function readAllDocs(): Promise<Record<CharacterDocKey, string>> {
  const [agent, user, memory] = await Promise.all([
    readDoc('agent'),
    readDoc('user'),
    readDoc('memory'),
  ]);
  return { agent, user, memory };
}
