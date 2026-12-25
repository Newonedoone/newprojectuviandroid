// ============================================
// Сессии общения с агентом (рабочая папка)
// ============================================
// В workspace/profiles/<id>/sessions/ для каждой сессии храним два файла.
// <id>.meta.json содержит данные для списка истории. В <id>.jsonl дописываем
// сообщения и сводки в порядке появления. При загрузке оркестратор использует
// текущий системный промпт активного профиля.

import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getProfileDir } from '../profiles/registry';
import type { AvatarInteraction } from '../../preload/avatar-interaction';

// Системный промпт не записываем. Вызовы хранятся в сообщениях assistant,
// результаты инструментов идут отдельными записями tool.
export type SessionRole = 'user' | 'assistant' | 'tool';

/** Источник реплики пользователя, включая взаимодействие с аватаром. */
export type MessageVia = 'text' | 'voice' | 'interaction';

/** Вызов инструмента в assistant-сообщении (для контекста и чипа в UI). */
export interface SessionToolCall {
  id: string;
  name: string;
  args: unknown;
}

/**
 * Одна строка <id>.jsonl. Базовые поля (role/content/ts) — у всех; tool-поля
 * (toolCalls у assistant; name/toolCallId/result у tool) — только у агентских
 * записей. Так формат остаётся обратносовместимым со старыми логами (user/
 * assistant без tool-полей).
 */
export interface SessionMessage {
  role: SessionRole;
  /** Текст реплики; для tool-записи — пусто (результат в `result`). */
  content: string;
  /** ISO-таймстемп; проставляется при записи. */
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
  /** tool: JSON-результат выполнения инструмента. */
  result?: unknown;
}

/**
 * Сводка старой части диалога.
 * Дописывается в <id>.jsonl отдельной строкой и сворачивает ВСЁ, что выше него в
 * файле (граница — ПОЗИЦИЯ записи, не явный указатель → не может рассинхрониться).
 * Дискриминатор `type:"summary"` отличает его от сообщений (у тех `type` отсутствует
 * или "message"). Метаданные (coversThroughTs/replaces/model) — для UI/отладки,
 * корректности не влияют. Транскрипт остаётся append-only: компакция дописывает
 * чекпойнт, ничего не переписывая (старые сообщения остаются выше).
 */
export interface SessionSummary {
  type: 'summary';
  ts: string;
  /** Текст резюме (проза/markdown) — кладётся в контекст модели как system-сообщение. */
  summary: string;
  /** Докуда (по ts последнего свёрнутого сообщения) — для UI «свёрнуто до …». */
  coversThroughTs?: string;
  /** Сколько сообщений свёрнуто этим чекпойнтом — для UI «свёрнуто N». */
  replaces?: number;
  /** Какой моделью построено резюме — для отладки/репро. */
  model?: string;
}

/** Одна распарсенная строка <id>.jsonl: обычное сообщение либо чекпойнт-резюме. */
export type SessionEntry = SessionMessage | SessionSummary;

/** Чекпойнт-резюме ли это (а не обычное сообщение). */
export function isSessionSummary(entry: SessionEntry): entry is SessionSummary {
  return (entry as { type?: string }).type === 'summary';
}

/** Полезная нагрузка дозаписи (без проставляемого ts). */
export type AppendMessage = Omit<SessionMessage, 'ts'>;

/** Полезная нагрузка дозаписи чекпойнта-резюме (без проставляемого ts). */
export type AppendSummary = Omit<SessionSummary, 'ts'>;

/** Содержимое <id>.meta.json — саммари сессии для списка истории. */
export interface SessionMeta {
  titleInteraction?: AvatarInteraction;
  lastInteraction?: AvatarInteraction;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Последняя реплика (для превью в карточке списка). */
  lastMessage: string;
  messageCount: number;
}

/** Сколько символов реплики держать в title/lastMessage (превью в списке). */
const PREVIEW_LIMIT = 80;

function previewOf(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > PREVIEW_LIMIT ? `${clean.slice(0, PREVIEW_LIMIT)}…` : clean;
}

function getSessionsDir(): string {
  return join(getProfileDir(), 'sessions');
}

function metaPath(id: string): string {
  return join(getSessionsDir(), `${id}.meta.json`);
}

function logPath(id: string): string {
  return join(getSessionsDir(), `${id}.jsonl`);
}

// ── Кэш мет в памяти (оптимизация списка History) ────────────────
// list() при каждом вызове перечитывал ВСЕ *.meta.json (при сотнях сессий —
// сотни файловых чтений на каждый заход в History и на каждый refreshList).
// Держим Map id→meta: первый list() наполняет её одним сканом диска, дальше
// диск на чтение списка не трогаем. Инвалидация надёжна по построению: ВСЕ
// мутации файлов сессий идут через writeMeta/deleteSession ЭТОГО модуля
// (IPC-append из renderer и watcher-ходы orchestrator'а — оба через
// appendMessage), поэтому кэш обновляется в тех же точках, что и диск.
// Ручная правка файлов при РАБОТАЮЩЕМ приложении кэшем не увидится до
// перезапуска — принятая цена (так же живёт electron-store).
// Кэш привязан к папке: у каждого профиля своя история, и при смене
// активного профиля кэш чужой папки не должен отвечать за новую.
let metaCache: Map<string, SessionMeta> | null = null;
let metaCacheDir: string | null = null;

/** Кэш мет текущей папки сессий; кэш другой папки (сменился профиль) сбрасывается. */
function currentMetaCache(): Map<string, SessionMeta> | null {
  if (metaCacheDir !== getSessionsDir()) {
    metaCache = null;
    metaCacheDir = null;
  }
  return metaCache;
}

async function readMeta(id: string): Promise<SessionMeta | null> {
  // Кэш-попадание избавляет и appendMessage/renameSession от чтения с диска.
  const cached = currentMetaCache()?.get(id);
  if (cached) return cached;
  try {
    return JSON.parse(await readFile(metaPath(id), 'utf8')) as SessionMeta;
  } catch {
    return null;
  }
}

async function writeMeta(meta: SessionMeta): Promise<void> {
  await mkdir(getSessionsDir(), { recursive: true });
  await writeFile(metaPath(meta.id), JSON.stringify(meta, null, 2), 'utf8');
  currentMetaCache()?.set(meta.id, meta);
}

/**
 * Список сессий (саммари), отсортированный по updatedAt (свежие сверху). Первый
 * вызов сканирует диск (только *.meta.json — длинные диалоги не парсятся) и
 * наполняет кэш; последующие отвечают из памяти.
 */
export async function listSessions(): Promise<SessionMeta[]> {
  const cached = currentMetaCache();
  if (cached) {
    return [...cached.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  const dir = getSessionsDir();
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    // папки ещё нет — сессий нет; кэш всё равно заводим
    metaCache = new Map();
    metaCacheDir = dir;
    return [];
  }
  const ids = entries
    .filter((name) => name.endsWith('.meta.json'))
    .map((name) => name.slice(0, -'.meta.json'.length));
  const metas = await Promise.all(ids.map((id) => readMeta(id)));
  const valid = metas.filter((m): m is SessionMeta => m !== null);
  metaCache = new Map(valid.map((m) => [m.id, m]));
  metaCacheDir = dir;
  return valid.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Прочитать сырой <id>.jsonl (отсутствует/пуст → ''). */
async function readLog(id: string): Promise<string> {
  try {
    return await readFile(logPath(id), 'utf8');
  } catch {
    return ''; // лог пуст/отсутствует — пустой диалог
  }
}

/** Распарсить <id>.jsonl в упорядоченный список записей (сообщения + чекпойнты). */
function parseEntries(raw: string): SessionEntry[] {
  const entries: SessionEntry[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as SessionEntry);
    } catch {
      // битую строку пропускаем, остальной лог не теряем
    }
  }
  return entries;
}

/**
 * Полная сессия (meta + упорядоченные записи) — для отображения в ChatPage. Чекпойнты-
 * резюме в выдаче ОСТАЮТСЯ: renderer рисует их тонким разделителем «… earlier
 * messages summarized» на их позиции (полный транскрипт виден, ничего не теряется).
 * Реконструкцию контекста модели с учётом резюме делает readSessionContext (main).
 */
export async function readSession(
  id: string,
): Promise<{ meta: SessionMeta; entries: SessionEntry[] } | null> {
  const meta = await readMeta(id);
  if (!meta) return null;
  return { meta, entries: parseEntries(await readLog(id)) };
}

/**
 * Контекст модели для загрузки сессии: ПОСЛЕДНЕЕ резюме (если
 * есть) + сообщения ПОСЛЕ него дословно. Чекпойнт сворачивает всё, что выше него в
 * файле; берём последний (last-wins по позиции) и весь хвост за ним. Без чекпойнтов —
 * summary:null и все сообщения (поведение как раньше). Оркестратор собирает из этого
 * «system-промпт + резюме как system + хвост» (см. loadSession).
 */
export async function readSessionContext(
  id: string,
): Promise<{ summary: string | null; messages: SessionMessage[] }> {
  const entries = parseEntries(await readLog(id));
  let lastSummaryAt = -1;
  for (let i = 0; i < entries.length; i++) {
    if (isSessionSummary(entries[i])) lastSummaryAt = i;
  }
  const summary = lastSummaryAt >= 0 ? (entries[lastSummaryAt] as SessionSummary).summary : null;
  // Хвост — всё после последнего чекпойнта (там по определению только сообщения).
  const messages = entries
    .slice(lastSummaryAt + 1)
    .filter((e): e is SessionMessage => !isSessionSummary(e));
  return { summary, messages };
}

/**
 * Дописать сообщение в сессию. Файлы создаются лениво при первой реплике; meta
 * создаётся из первого сообщения пользователя (title = его превью). Возвращает
 * обновлённый meta (renderer обновляет им список без полного перечитывания).
 */
export async function appendMessage(id: string, message: AppendMessage): Promise<SessionMeta> {
  await mkdir(getSessionsDir(), { recursive: true });
  const now = new Date().toISOString();
  const record: SessionMessage = { ...message, ts: now };
  await appendFile(logPath(id), `${JSON.stringify(record)}\n`, 'utf8');

  // Превью для списка обновляем только текстовыми репликами (user/assistant) —
  // tool-записи без текста не должны затирать lastMessage пустотой.
  const preview = message.content.trim() ? previewOf(message.content) : null;
  const existing = await readMeta(id);
  const meta: SessionMeta = existing
    ? {
        ...existing,
        updatedAt: now,
        ...(preview ? { lastMessage: preview, lastInteraction: message.interaction } : {}),
        messageCount: existing.messageCount + 1,
      }
    : {
        id,
        // Заголовок — превью первой реплики (обычно сообщение пользователя).
        title: preview || 'New chat',
        ...(message.interaction
          ? { titleInteraction: message.interaction, lastInteraction: message.interaction }
          : {}),
        createdAt: now,
        updatedAt: now,
        lastMessage: preview || '',
        messageCount: 1,
      };
  await writeMeta(meta);
  return meta;
}

/**
 * Сводка заменяет предшествующие сообщения при восстановлении контекста модели.
 * В журнале остаётся вся история. Запись сводки не меняет счётчик сообщений,
 * последнюю реплику и время обновления сессии в метаданных.
 */
export async function appendSummary(id: string, summary: AppendSummary): Promise<void> {
  await mkdir(getSessionsDir(), { recursive: true });
  const record: SessionSummary = { ...summary, type: 'summary', ts: new Date().toISOString() };
  await appendFile(logPath(id), `${JSON.stringify(record)}\n`, 'utf8');
}

/** Переименовать сессию (правка title в meta). Возвращает обновлённый meta или null. */
export async function renameSession(id: string, title: string): Promise<SessionMeta | null> {
  const meta = await readMeta(id);
  if (!meta) return null;
  const updated: SessionMeta = { ...meta, title: title.trim() || meta.title };
  if (title.trim()) delete updated.titleInteraction;
  await writeMeta(updated);
  return updated;
}

/** Удалить сессию (оба файла; отсутствующие игнорируем). */
export async function deleteSession(id: string): Promise<void> {
  currentMetaCache()?.delete(id);
  await Promise.all([
    unlink(metaPath(id)).catch(() => undefined),
    unlink(logPath(id)).catch(() => undefined),
  ]);
}
