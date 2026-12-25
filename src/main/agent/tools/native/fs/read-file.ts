// ============================================
// NATIVE TOOL — read_file
// ============================================
// Прочитать файл ВНУТРИ белого списка директорий (граница — resolveWithinRoots из
// agent/fs-access). Диспетчер по расширению, парсеры под форматы НЕ пишем сами:
//   - plain-text (txt/md/csv/json/xml/yaml/html/код/логи): читаем UTF-8 напрямую.
//     HTML — тоже ИСХОДНИКОМ (раньше чистили htmlToPlainText, но тогда
//     edit_file не находил в файле фрагмент из очищенного текста, а номера строк не
//     совпадали с файлом; веб-страницы читает web_fetch);
//   - PDF → unpdf (serverless-сборка pdf.js), DOCX → mammoth — обе ИЗВЛЕКАЮТ текст
//     (read-only; запись этих форматов — другие либы, in-place правка нереальна);
//   - XLSX/PPTX/ODF/RTF/EPUB → officeparser (pure-JS): извлечение в
//     Markdown (структура таблиц/слайдов ценна модели), картинки/OCR выключены;
//   - legacy-OLE (.doc/.xls/.ppt), iWork и бинарь — честный отказ с типом/размером.
// Картинки сюда НЕ идут (для них read_image через vision).
//
// Порции по строкам: текст отдаётся строками с номерами (`12→…`) от `offset`,
// не больше `limit` строк и не больше tools.fs.maxFileChars символов вместе с номерами;
// в конце — подсказка, с какого offset читать дальше. Раньше отдавались только первые
// maxFileChars символов, а середину крупного файла модель не видела вовсе. Для документов —
// те же строки извлечённого текста. Номера нужны модели, чтобы сослаться на место и
// вернуться к нему; в edit_file она копирует фрагмент БЕЗ них (сказано в описаниях).
//
// risk `sensitive`: содержимое файла уходит LLM-провайдеру в сеть (приватность) →
// approval при `balanced`.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { extractText, getDocumentProxy } from 'unpdf';
import mammoth from 'mammoth';
import { parseOffice } from 'officeparser';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWithinRoots } from '../../../fs-access';

// Для legacy-OLE (.doc/.xls/.ppt) и iWork нет обработчика. Возвращаем
// ошибку с указанием формата, чтобы не прочитать бинарный файл как текст.
// Экспорт: тем же перечнем пользуются вложения чата (agent/attachments.ts).
export const RICH_DOC_EXT = new Set(['.doc', '.xls', '.ppt', '.pages', '.numbers', '.key']);

// Rich-документы, извлекаемые officeparser'ом. PDF/DOCX намеренно остаются
// на проверенных unpdf/mammoth — консолидация на officeparser отложена до его обкатки.
// Экспорт — для вложений чата (agent/attachments.ts).
export const OFFICE_DOC_EXT = new Set(['.xlsx', '.pptx', '.odt', '.ods', '.odp', '.rtf', '.epub']);

/** Похоже на бинарь? Ищем нулевой байт в первых sniff байтах (надёжный признак не-текста).
 *  Экспорт — для вложений чата (agent/attachments.ts). */
export function looksBinary(buf: Buffer, sniff: number): boolean {
  const n = Math.min(buf.length, sniff);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/** PDF → текст (unpdf: serverless pdf.js; mergePages — единая строка).
 *  Экспорт — для вложений чата (agent/attachments.ts). */
export async function extractPdfText(buf: Buffer): Promise<string> {
  // verbosity 0 = только ошибки: предупреждения pdf.js о шрифтах/структуре
  // («TT: undefined function», «Indexing all PDF objects») на текст не влияют, а поиск
  // search_in_files по папке с документами сыпал их в файл-лог десятками.
  const pdf = await getDocumentProxy(new Uint8Array(buf), { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

/** DOCX → сырой текст (mammoth: абзацы через двойной перевод строки).
 *  Экспорт — для вложений чата (agent/attachments.ts). */
export async function extractDocxText(buf: Buffer): Promise<string> {
  const { value } = await mammoth.extractRawText({ buffer: buf });
  return value;
}

/** XLSX/PPTX/ODF/RTF/EPUB → Markdown (officeparser). Передаём ПУТЬ — роутинг
 *  парсера идёт по расширению (детерминированнее магических байт Buffer-входа).
 *  Картинки выключены с обоих концов: extractAttachments при парсинге и includeImages
 *  при генерации — иначе встроенные картинки резолвятся в base64 data-URI и раздувают
 *  текст до капа maxFileChars. OCR у officeparser выключен по умолчанию (tesseract.js
 *  при этом лениво НЕ грузится). Экспорт — для вложений чата (agent/attachments.ts). */
export async function extractOfficeText(filePath: string): Promise<string> {
  const ast = await parseOffice(filePath, { extractAttachments: false });
  const { value } = await ast.to('md', {
    includeImages: false,
    generateIds: false, // без авто-якорей заголовков `{#slug}` (дефолт true — шум для LLM)
    ignoreInternalLinks: true, // внутренние переходы/закладки документа модели не нужны
  });
  return value;
}

/** Разделитель номера строки и её текста в выдаче (`12→text`). */
const LINE_NUMBER_SEP = '→';

/** Порция строк для ответа модели. */
interface LinePortion {
  text: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  /** После endLine в файле есть ещё строки. */
  truncated: boolean;
  note?: string;
}

/**
 * Нарезать текст на порцию строк с номерами: от `offset` (с 1), не больше `limit` строк и
 * не больше `maxChars` символов вместе с номерами. Строку, которая одна не влезает в
 * порцию (минифицированный код, PDF-страница одной строкой), режем до порции с пометкой —
 * дальше её не прочитать, но и такую строку модель всё равно не правила бы.
 */
function linePortion(
  text: string,
  offset: number | undefined,
  limit: number | undefined,
  maxChars: number,
): LinePortion | { error: string } {
  const lines = text.split(/\r?\n/);
  // Перевод строки в конце файла — не отдельная пустая строка.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const totalLines = lines.length;

  const startLine = offset ?? 1;
  if (startLine > totalLines) {
    return {
      error: `offset ${startLine} is past the end of the file — it has ${totalLines} line${totalLines === 1 ? '' : 's'}.`,
    };
  }
  const maxLines = limit ?? Infinity;

  const out: string[] = [];
  let used = 0;
  let longLineCut = false;
  for (let i = startLine - 1; i < totalLines && out.length < maxLines; i++) {
    const line = `${i + 1}${LINE_NUMBER_SEP}${lines[i]}`;
    if (out.length === 0 && line.length > maxChars) {
      out.push(line.slice(0, maxChars));
      longLineCut = true;
      break;
    }
    if (used + line.length + 1 > maxChars) break;
    out.push(line);
    used += line.length + 1;
  }

  const endLine = startLine + out.length - 1;
  const truncated = endLine < totalLines;
  const notes: string[] = [];
  if (longLineCut) {
    notes.push(
      `Line ${startLine} is too long to show in full — only its first ${maxChars} characters are shown.`,
    );
  }
  if (startLine > 1 || truncated) {
    notes.push(
      `Showing lines ${startLine}-${endLine} of ${totalLines}.` +
        (truncated ? ` Use offset=${endLine + 1} to continue.` : ''),
    );
  }
  return {
    text: out.join('\n'),
    startLine,
    endLine,
    totalLines,
    truncated,
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  };
}

export const readFileTool = defineTool({
  name: 'read_file',
  description:
    'Read the contents of a file inside a folder the user has allowed. Reads plain-text files (notes, code, CSV, JSON, HTML source, config, etc.) and extracts text from rich documents: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), OpenDocument (.odt/.ods/.odp), RTF and EPUB. Legacy binary Office formats (.doc, .xls, .ppt), Apple iWork files and other binary files are not supported; for images use read_image. ' +
    `Returns the text as numbered lines ("12${LINE_NUMBER_SEP}text"; the number and "${LINE_NUMBER_SEP}" are not part of the file), up to about ${CFG.tools.fs.maxFileChars} characters per call. If the file is longer, the result says which lines are shown and the offset to continue from; use offset and limit to read a specific part of a large file. The path must be inside an allowed folder.`,
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path to the file. Must be inside an allowed folder.'),
    offset: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Line number to start reading from (1 = first line). Default: 1.'),
    limit: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Maximum number of lines to return. Default: as many as fit in one read.'),
  }),
  risk: 'sensitive',
  speakLabel: 'Reading the file',
  execute: async ({ path: input, offset, limit }, ctx) => {
    const cfg = CFG.tools.fs;

    const r = await resolveWithinRoots(input);
    if (!r.ok) return { ok: false, error: r.error };
    const real = r.real;

    let stat: import('node:fs').Stats;
    try {
      stat = await fsp.stat(real);
    } catch {
      return { ok: false, error: 'That file could not be read.' };
    }
    if (stat.isDirectory()) {
      return { ok: false, error: 'That path is a folder — use list_dir to see its contents.' };
    }

    const ext = path.extname(real).toLowerCase();

    // --- Rich-документы (PDF/DOCX/офисные): извлечение текста библиотекой ---
    if (ext === '.pdf' || ext === '.docx' || OFFICE_DOC_EXT.has(ext)) {
      if (stat.size > cfg.maxDocBytes) {
        return {
          ok: false,
          error: `That document is too large to read (${stat.size} bytes; limit ${cfg.maxDocBytes}).`,
          type: ext,
          bytes: stat.size,
        };
      }
      let text: string;
      try {
        if (OFFICE_DOC_EXT.has(ext)) {
          text = await extractOfficeText(real);
        } else {
          let buf: Buffer;
          try {
            buf = await fsp.readFile(real, { signal: ctx.signal });
          } catch {
            return { ok: false, error: 'That file could not be read.' };
          }
          text = ext === '.pdf' ? await extractPdfText(buf) : await extractDocxText(buf);
        }
      } catch (e) {
        console.warn(
          `[Agent][tool] read_file: ${ext} extract failed:`,
          e instanceof Error ? e.message : e,
        );
        return {
          ok: false,
          error: `Could not read that ${ext} file — it may be corrupted, password-protected, or unsupported.`,
          type: ext,
          bytes: stat.size,
        };
      }
      if (!text.trim()) {
        return {
          ok: true,
          path: real,
          bytes: stat.size,
          truncated: false,
          text: '',
          note: 'No extractable text (the document may contain only images or be empty).',
        };
      }
      // Извлечённый текст не правится, поэтому края обрезаем, как раньше (пустые строки
      // в начале/конце — артефакт извлечения, не содержимое).
      const portion = linePortion(text.trim(), offset, limit, cfg.maxFileChars);
      if ('error' in portion) return { ok: false, error: portion.error };
      return { ok: true, path: real, bytes: stat.size, ...portion };
    }

    // --- Прочие rich-doc (legacy-OLE, iWork): не поддерживаем ---
    if (RICH_DOC_EXT.has(ext)) {
      return {
        ok: false,
        error: `Reading ${ext} files is not supported — supported documents are plain text, PDF, DOCX, XLSX, PPTX, ODT/ODS/ODP, RTF and EPUB.`,
        type: ext,
        bytes: stat.size,
      };
    }

    // --- Plain text ---
    if (stat.size > cfg.maxFileBytes) {
      return {
        ok: false,
        error: `That file is too large to read (${stat.size} bytes; limit ${cfg.maxFileBytes}).`,
      };
    }
    let buf: Buffer;
    try {
      buf = await fsp.readFile(real, { signal: ctx.signal });
    } catch {
      // Отмена/таймаут разрулит executeWithGuards (гонка с гейтом); иначе — ошибка чтения.
      return { ok: false, error: 'That file could not be read.' };
    }
    if (looksBinary(buf, cfg.binarySniffBytes)) {
      return {
        ok: false,
        error: 'This looks like a binary file, not text — cannot read it.',
        type: ext || 'unknown',
        bytes: stat.size,
      };
    }
    // Без trim: номера строк обязаны совпадать с файлом (по ним модель читает дальше и правит).
    const text = buf.toString('utf8');
    if (text === '') {
      return {
        ok: true,
        path: real,
        bytes: 0,
        totalLines: 0,
        truncated: false,
        text: '',
        note: 'The file is empty.',
      };
    }
    const portion = linePortion(text, offset, limit, cfg.maxFileChars);
    if ('error' in portion) return { ok: false, error: portion.error };
    return { ok: true, path: real, bytes: stat.size, ...portion };
  },
});
