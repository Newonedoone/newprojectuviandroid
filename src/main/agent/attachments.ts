// ============================================
// CHAT ATTACHMENTS — вложения из полей ввода чата
// ============================================
// Локальные файлы, прикреплённые пользователем к реплике через плюсик в инпуте
// (Home ControlBar / ChatPage / окно чата). Два звена:
//
//  1. СТЭШ ОЖИДАЮЩИХ ВЛОЖЕНИЙ. Выбор файла идёт через системный диалог в main
//     (ipc/agent.ts → dialog.showOpenDialog, прецедент mcp:pickTarball): путь
//     НЕ покидает main — renderer получает только opaque-id + имя/размер для
//     чипа. Отправка реплики передаёт id, main резолвит их сам. Байты до
//     отправки не читаются (в стэше только путь/имя/размер), поэтому TTL не
//     нужен — только кап записей от утечки (чипы умерли вместе с окном и т.п.).
//
//  2. ОБРАБОТКА ПРИ ОТПРАВКЕ (processChatAttachments) — калька MIME-веток
//     api-server/server.ts::runJob, но для локальных файлов:
//       - для изображений проверяем visionAvailable и вызываем encodeImageForVision;
//       - аудио передаём в transcribe(), текст добавляем в контекст;
//       - документы читаем с ограничениями read_file. Пользователь уже выбрал
//         вложение, поэтому отдельный вызов инструмента не нужен.
//       - неподдерживаемое/бинарь/сверх капа → метаданные + вежливая пометка
//         (модель объяснит сама — паттерн API-сервера).
//     Ошибки любого файла ход НЕ роняют и модалок не поднимают: processChat-
//     Attachments не бросает — всё превращается в пометки для модели.
//
// Инвариант персиста прежний: байты/извлечённый текст живут только в памяти
// контекста текущего хода; в History/.jsonl уходят маркеры `[file: …]`/
// `[photo: …]`/`[audio: …]` (displayText), после перезапуска в контексте
// остаётся только маркер.

import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { nativeImage } from 'electron';
import { transcribe } from '../ai/stt';
import { AGENT_CONFIG as CFG } from './config';
import type { IncomingImage } from './incoming';
import { encodeImageForVision } from './tools/native/vision-stash';
import {
  RICH_DOC_EXT,
  OFFICE_DOC_EXT,
  looksBinary,
  extractPdfText,
  extractDocxText,
  extractOfficeText,
} from './tools/native/fs/read-file';
import { truncate, htmlToPlainText } from './tools/native/search/shared';

/** Метаданные ожидающего вложения для чипа в renderer (путь наружу не отдаём). */
export interface ChatAttachmentMeta {
  id: string;
  name: string;
  size: number;
}

interface PendingAttachment extends ChatAttachmentMeta {
  path: string;
}

/** Кап записей стэша — бэкстоп от утечки осиротевших выборов (записи крошечные —
 *  путь+имя, поэтому без TTL; вытеснение старейших, Map держит порядок вставки). */
const MAX_PENDING = 128;

/** Кап медиа-файла (картинка/аудио) — паритет с MAX_FILE_BYTES API-сервера и
 *  MAX_MEDIA_BYTES вотчера. Документы капятся своими лимитами CFG.tools.fs. */
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

/** Кап картинок на ход — паритет с MAX_IMAGES API-сервера. */
const MAX_IMAGES = 3;

/** Кап вложений в одной реплике (валидируется и на границе IPC). */
export const MAX_ATTACHMENTS_PER_MESSAGE = 8;

// Классификация по расширению (у локального файла MIME от ОС нет). Наборы —
// по факту возможностей пайплайна: картинки декодирует nativeImage (webp/gif при
// неудаче уходят провайдеру как есть — PHOTO_MIME_PASSTHROUGH), аудио ест STT
// (mime/имя пробрасываются в transcribe), документы — извлекалки read_file.
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
};

/** MIME картинок, которые мультимодальные провайдеры едят «как есть» (зеркало
 *  API-сервера) — фолбэк, когда nativeImage не смог декодировать байты. */
const PHOTO_MIME_PASSTHROUGH = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// ------------------------------------------------------------------ стэш выбора

const pending = new Map<string, PendingAttachment>();

/** Положить выбранный в диалоге файл в стэш; вернуть метаданные для чипа. */
export function registerPendingAttachment(filePath: string, size: number): ChatAttachmentMeta {
  const id = randomUUID();
  const meta: ChatAttachmentMeta = { id, name: path.basename(filePath), size };
  pending.set(id, { ...meta, path: filePath });
  while (pending.size > MAX_PENDING) {
    const oldest = pending.keys().next().value;
    if (oldest === undefined) break;
    pending.delete(oldest);
  }
  return meta;
}

/** Убрать вложение из стэша (крестик на чипе). Неизвестный id — no-op. */
export function discardPendingAttachment(id: string): void {
  pending.delete(id);
}

/**
 * Забрать вложения реплики из стэша (отправка потребляет записи). Протухшие/
 * неизвестные id молча пропускаются (лог) — реплика уходит без потерянного файла.
 */
export function takePendingAttachments(ids: string[]): PendingAttachment[] {
  const out: PendingAttachment[] = [];
  for (const id of ids.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
    const att = pending.get(id);
    if (!att) {
      console.warn('[Agent] chat attachment not found in stash (evicted?):', id);
      continue;
    }
    pending.delete(id);
    out.push(att);
  }
  return out;
}

// ------------------------------------------------------------------- обработка

/** Итог обработки вложений одной реплики. */
export interface ProcessedAttachments {
  /** Маркеры для History/пузыря (`[file: …]`, `[photo: …]`, `[audio: …]`). */
  markers: string[];
  /** Блоки для raw-контекста LLM: метаданные + извлечённый текст/транскрипт. */
  blocks: string[];
  /** Пометки об ошибках/ограничениях (только модель — объяснит пользователю). */
  notes: string[];
  /** Картинки → file-части user-сообщения (opts.images в handleUserText). */
  images: IncomingImage[];
}

function kb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Заголовок-метаданные файла в raw-блоке (модель видит имя/тип/размер).
function headerOf(att: PendingAttachment, mime: string | null, ext: string): string {
  return `[Attached file: "${att.name}" (${mime ?? (ext || 'unknown type')}, ${kb(att.size)})]`;
}

/**
 * Обработать вложения реплики по MIME-веткам. НЕ бросает: любая проблема файла
 * (нет на диске, сверх капа, нет STT/vision, битый формат) превращается в
 * пометку для модели — ход уходит в любом случае. `visionOk` — умеет ли активная
 * LLM картинки (Orchestrator.visionAvailable, в момент отправки).
 */
export async function processChatAttachments(
  atts: PendingAttachment[],
  visionOk: boolean,
): Promise<ProcessedAttachments> {
  const res: ProcessedAttachments = { markers: [], blocks: [], notes: [], images: [] };

  for (const att of atts) {
    const ext = path.extname(att.name).toLowerCase();

    // --- Картинка → vision (гейт и капы — как у фото вотчера/API) ---
    if (ext in IMAGE_MIME_BY_EXT) {
      const mime = IMAGE_MIME_BY_EXT[ext];
      res.markers.push(`[photo: ${att.name}]`);
      res.blocks.push(headerOf(att, mime, ext));
      if (!visionOk) {
        res.notes.push(
          `[An image "${att.name}" was attached, but the current AI model cannot see images. ` +
            `Let the user know you could not look at it.]`,
        );
        continue;
      }
      if (res.images.length >= MAX_IMAGES) {
        res.notes.push(
          `[More than ${MAX_IMAGES} images were attached — the extra ones were not loaded.]`,
        );
        continue;
      }
      try {
        const buf = await readCapped(att, MAX_MEDIA_BYTES);
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          const { data, mediaType, size } = encodeImageForVision(img);
          console.log(`[Agent] chat image attached (${size.width}x${size.height} ${mediaType})`);
          res.images.push({ data, mediaType });
        } else if (PHOTO_MIME_PASSTHROUGH.has(mime)) {
          console.log(`[Agent] chat image attached as-is (${mime}, no downscale)`);
          res.images.push({ data: buf.toString('base64'), mediaType: mime });
        } else {
          throw new Error(`unsupported image format (${mime})`);
        }
      } catch (e) {
        res.notes.push(loadFailNote('image', att.name, e));
      }
      continue;
    }

    // --- Аудио → STT-транскрипт в raw (ошибка — пометка, не модалка) ---
    if (ext in AUDIO_MIME_BY_EXT) {
      const mime = AUDIO_MIME_BY_EXT[ext];
      res.markers.push(`[audio: ${att.name}]`);
      try {
        const buf = await readCapped(att, MAX_MEDIA_BYTES);
        const transcript = (
          await transcribe(new Uint8Array(buf), { mimeType: mime, fileName: att.name })
        ).trim();
        if (!transcript) throw new Error('empty transcript');
        console.log(`[Agent] chat audio transcribed (${transcript.length} chars)`);
        res.blocks.push(
          `${headerOf(att, mime, ext)}\n[Transcript of "${att.name}": ${transcript}]`,
        );
      } catch (e) {
        res.blocks.push(headerOf(att, mime, ext));
        res.notes.push(
          `[An audio file "${att.name}" was attached, but it could not be transcribed ` +
            `(${reasonOf(e)}). Let the user know you could not listen to it.]`,
        );
      }
      continue;
    }

    // --- Документ: PDF/DOCX/офисные/plain-text — инлайн-извлечение (капы read_file) ---
    res.markers.push(`[file: ${att.name}]`);
    const header = headerOf(att, null, ext);
    const cfg = CFG.tools.fs;

    if (ext === '.pdf' || ext === '.docx' || OFFICE_DOC_EXT.has(ext)) {
      if (att.size > cfg.maxDocBytes) {
        res.blocks.push(header);
        res.notes.push(tooLargeNote(att.name, cfg.maxDocBytes));
        continue;
      }
      try {
        let text: string;
        if (OFFICE_DOC_EXT.has(ext)) {
          text = await extractOfficeText(att.path);
        } else {
          const buf = await fsp.readFile(att.path);
          text = ext === '.pdf' ? await extractPdfText(buf) : await extractDocxText(buf);
        }
        text = text.trim();
        if (text) {
          res.blocks.push(`${header}\n${contentBlock(att.name, text, cfg.maxFileChars)}`);
        } else {
          res.blocks.push(header);
          res.notes.push(
            `[The document "${att.name}" has no extractable text (it may contain only ` +
              `images or be empty). Let the user know if they ask about its contents.]`,
          );
        }
      } catch (e) {
        res.blocks.push(header);
        res.notes.push(loadFailNote('document', att.name, e));
      }
      continue;
    }

    if (RICH_DOC_EXT.has(ext)) {
      res.blocks.push(header);
      res.notes.push(
        `[A file "${att.name}" was attached, but reading ${ext} files is not supported — ` +
          `supported documents are plain text, PDF, DOCX, XLSX, PPTX, ODT/ODS/ODP, RTF ` +
          `and EPUB. Let the user know you cannot read it.]`,
      );
      continue;
    }

    // Прочее — попытка plain-text (бинарь отсекает снифф нулевых байтов).
    if (att.size > cfg.maxFileBytes) {
      res.blocks.push(header);
      res.notes.push(tooLargeNote(att.name, cfg.maxFileBytes));
      continue;
    }
    try {
      const buf = await fsp.readFile(att.path);
      if (looksBinary(buf, cfg.binarySniffBytes)) {
        res.blocks.push(header);
        res.notes.push(
          `[A file "${att.name}" was attached, but it looks like a binary file, not text — ` +
            `you cannot read it. Let the user know.]`,
        );
        continue;
      }
      let text = buf.toString('utf8');
      if (ext === '.html' || ext === '.htm') text = htmlToPlainText(text);
      res.blocks.push(`${header}\n${contentBlock(att.name, text.trim(), cfg.maxFileChars)}`);
    } catch (e) {
      res.blocks.push(header);
      res.notes.push(loadFailNote('file', att.name, e));
    }
  }

  return res;
}

// Чтение медиа-файла с капом по размеру (проверка по stat из стэша ДО чтения).
async function readCapped(att: PendingAttachment, cap: number): Promise<Buffer> {
  if (att.size > cap) throw new Error(`file is too large (${att.size} bytes; limit ${cap})`);
  return fsp.readFile(att.path);
}

// Блок содержимого для raw-контекста (усечение — те же капы, что у read_file).
function contentBlock(name: string, text: string, maxChars: number): string {
  const truncated = text.length > maxChars;
  return `[Contents of "${name}"${truncated ? ' (truncated)' : ''}:\n${truncate(text, maxChars)}]`;
}

function reasonOf(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

function loadFailNote(kind: string, name: string, e: unknown): string {
  console.warn(`[Agent] chat attachment ${kind} "${name}" failed:`, reasonOf(e));
  return (
    `[A ${kind} "${name}" was attached, but it could not be loaded (${reasonOf(e)}). ` +
    `Let the user know you could not read it.]`
  );
}

function tooLargeNote(name: string, limit: number): string {
  return (
    `[A file "${name}" was attached, but it is too large to read (limit ${limit} bytes). ` +
    `Let the user know.]`
  );
}
