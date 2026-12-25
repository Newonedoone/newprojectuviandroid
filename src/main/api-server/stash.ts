// ============================================
// API SERVER — стэш вложений входящих запросов
// ============================================
// Документы API-запросов (не аудио и не картинки) в контекст LLM не вливаются — модель видит
// только метаданные ([Attachment: …] в raw-обёртке хода) и достаёт байты тулом save_attachment
// по ref. У мессенджеров тул в этот момент ПЕРЕ-СКАЧИВАЕТ файл с платформы; у API повторно
// скачать неоткуда (байты пришли один раз в теле HTTP-запроса) — поэтому держим их в памяти.
// Диска стэш не касается вовсе (инвариант вотчера «байты вложений не персистятся»): файл
// появляется на диске только по явной просьбе пользователя через save_attachment.
//
// Жизненный цикл — НЕ «до конца хода», а кап+TTL: «а сохрани тот файл» следующим ходом должен
// работать (паритет с рефами мессенджеров — Telegram file id постоянный, Discord URL ~сутки).
// Протух/вытеснен/рестарт приложения ⇒ ref невалиден, тул отдаёт модели внятную ошибку.

import { randomUUID } from 'node:crypto';

/** Запись стэша (форма совместима с FetchedMedia вотчера — хвост save_attachment общий). */
export interface ApiAttachment {
  bytes: Uint8Array;
  fileName?: string;
  mimeType?: string;
}

/** TTL записи: «сохрани тот файл» разумно и позже хода, но вечно держать байты незачем. */
const TTL_MS = 60 * 60 * 1000;
/** Кап записей (вытеснение старейших) — потолок памяти вместе с капом файла 20 МБ. */
const MAX_ENTRIES = 32;

const stash = new Map<string, ApiAttachment & { at: number }>();

// Ленивая уборка (без таймеров): TTL-протухшие — на каждом обращении, старейшие — при
// переполнении. Map держит порядок вставки — первый ключ и есть старейший.
function sweep(): void {
  const now = Date.now();
  for (const [id, e] of stash) if (now - e.at > TTL_MS) stash.delete(id);
  while (stash.size > MAX_ENTRIES) {
    const oldest = stash.keys().next().value;
    if (oldest === undefined) break;
    stash.delete(oldest);
  }
}

/** Положить вложение; вернуть ref для метаданных [Attachment: …]. */
export function putApiAttachment(att: ApiAttachment): string {
  const id = randomUUID();
  stash.set(id, { ...att, at: Date.now() });
  sweep();
  return id;
}

/** Достать вложение по ref (save_attachment, ветка `api`). null — нет/протухло/рестарт. */
export function getApiAttachment(ref: string): ApiAttachment | null {
  sweep();
  const e = stash.get(ref);
  return e ? { bytes: e.bytes, fileName: e.fileName, mimeType: e.mimeType } : null;
}
