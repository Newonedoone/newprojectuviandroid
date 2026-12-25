// ============================================
// NATIVE TOOL — search_in_files (поиск ПО СОДЕРЖИМОМУ)
// ============================================
// Ищем в содержимом файлов буквальную подстроку без учёта регистра. Возвращаем
// номера строк для последующего чтения через read_file с offset. Поиск по имени
// использует другой алгоритм, в частности игнорирует разделители. Разные методы
// позволяют модели выбрать нужный поиск без дополнительного параметра.
//
// path — файл или папка внутри белого списка; пусто — все разрешённые папки. Обход — общий
// walkAllowed (BFS, без тяжёлых папок, симлинки не читаем). Что ищется:
//   - plain-text до maxFileBytes (бинарь — по нулевому байту, как у read_file; HTML —
//     исходником, как у read_file);
//   - PDF, DOCX и другие поддерживаемые документы до maxDocBytes обрабатываем
//     так же, как read_file. Пропускаем legacy-OLE и iWork;
//   - заведомо медиа/архивы — пропускаем по расширению, не читая.
// Номера строк совпадают с read_file (те же /\r?\n/; у документов — тот же trim краёв
// извлечённого текста) — модель сразу читает место через offset. Регулярных выражений нет:
// модели ошибаются с экранированием, а неудачное выражение может надолго повесить поиск.
//
// Лимиты (CFG.tools.fs.search.content): всего совпадений / на файл / мягкий бюджет времени —
// документы извлекаются медленно, поэтому по бюджету отдаём найденное с пометкой, а не ловим
// общий таймаут тула. risk `sensitive` (содержимое уходит провайдеру, как у read_file).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWithinRoots, getExistingRealRoots } from '../../../fs-access';
import { walkAllowed } from './walk';
import {
  extractDocxText,
  extractOfficeText,
  extractPdfText,
  looksBinary,
  OFFICE_DOC_EXT,
  RICH_DOC_EXT,
} from './read-file';

// Медиа, архивы и исполняемые — внутри текста не бывает; пропускаем по расширению, не читая
// (иначе мелкие читались бы зря до проверки на бинарь, а крупные числились бы «слишком большими»).
const NON_TEXT_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.heic',
  '.tif',
  '.tiff',
  '.psd',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.flac',
  '.aac',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.webm',
  '.zip',
  '.rar',
  '.7z',
  '.gz',
  '.tar',
  '.dmg',
  '.iso',
  '.exe',
  '.dll',
  '.msi',
  '.app',
  '.vrm',
  '.glb',
  '.onnx',
]);

/** Почему файл не искали. */
type SkipReason = 'unsupported' | 'too-large' | 'binary' | 'unreadable';

/** Текст файла для поиска или причина пропуска. */
async function searchableText(
  file: string,
  signal: AbortSignal,
): Promise<{ text: string; document: boolean } | { skip: SkipReason }> {
  const cfg = CFG.tools.fs;
  const ext = path.extname(file).toLowerCase();
  if (RICH_DOC_EXT.has(ext) || NON_TEXT_EXT.has(ext)) return { skip: 'unsupported' };
  const document = ext === '.pdf' || ext === '.docx' || OFFICE_DOC_EXT.has(ext);

  let size: number;
  try {
    size = (await fsp.stat(file)).size;
  } catch {
    return { skip: 'unreadable' };
  }
  if (size > (document ? cfg.maxDocBytes : cfg.maxFileBytes)) return { skip: 'too-large' };

  try {
    if (document) {
      const text = OFFICE_DOC_EXT.has(ext)
        ? await extractOfficeText(file)
        : ext === '.pdf'
          ? await extractPdfText(await fsp.readFile(file, { signal }))
          : await extractDocxText(await fsp.readFile(file, { signal }));
      // Тот же trim краёв, что у read_file для документов, — номера строк совпадут.
      return { text: text.trim(), document: true };
    }
    const buf = await fsp.readFile(file, { signal });
    if (looksBinary(buf, cfg.binarySniffBytes)) return { skip: 'binary' };
    return { text: buf.toString('utf8'), document: false };
  } catch {
    // Повреждённый/запароленный документ, нет доступа — пропускаем, поиск не валим.
    return { skip: 'unreadable' };
  }
}

/** Строка для ответа: целиком, если короткая, иначе окно вокруг совпадения. */
function snippet(line: string, at: number, queryLength: number, max: number): string {
  if (line.length <= max) return line.trim();
  const start = Math.max(0, Math.min(at - Math.floor((max - queryLength) / 2), line.length - max));
  const end = Math.min(line.length, start + max);
  return (start > 0 ? '…' : '') + line.slice(start, end).trim() + (end < line.length ? '…' : '');
}

interface LineHit {
  line: number;
  text: string;
}

interface FileHits {
  path: string;
  matches: LineHit[];
  /** Ещё столько совпадений в этом файле не показано (лимит на файл / общий лимит). */
  more?: number;
}

const SINGLE_FILE_SKIP_ERROR: Record<SkipReason, string> = {
  unsupported:
    'That type of file cannot be searched — supported are plain-text files (notes, code, config) and documents: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), OpenDocument, RTF and EPUB.',
  'too-large': 'That file is too large to search.',
  binary: 'This looks like a binary file, not text — it cannot be searched.',
  unreadable: 'That file could not be read — it may be corrupted or password-protected.',
};

export const searchInFilesTool = defineTool({
  name: 'search_in_files',
  description:
    'Search INSIDE files for a word or phrase and get the matching lines with their line numbers. Use it to find where something is mentioned (e.g. which note mentions a name) or to locate a function, setting or passage in a large file before reading it — then read just that part with read_file using offset (the line numbers are the same). Searches plain-text files (notes, code, config, CSV, HTML source…) and documents: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), OpenDocument, RTF and EPUB. Matching is case-insensitive and literal (not a regular expression) within a single line; for words that change their endings, search for the shorter stem. If you already know the file or the folder, ALWAYS pass it as path: searching all allowed folders reads every document there and can take up to 20 seconds, a single file takes a moment. To find files by their name, use search_files.',
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .describe('Text to look for, as it appears in the file (case-insensitive, literal).'),
    path: z
      .string()
      .optional()
      .describe(
        'A file or a folder to search in — pass it whenever you know it (much faster). Leave empty only to search ALL allowed folders. Must be inside an allowed folder.',
      ),
  }),
  risk: 'sensitive',
  speakLabel: 'Searching inside files',
  voiceNote: true, // обход и извлечение документов — секунды; проговаривание
  execute: async ({ query, path: input }, ctx) => {
    const cfg = CFG.tools.fs.search.content;
    if (!query.trim()) return { ok: false, error: 'Search query is empty.' };
    if (/[\r\n]/.test(query)) {
      return {
        ok: false,
        error: 'Search for text within a single line — the query cannot contain line breaks.',
      };
    }
    const needle = query.toLowerCase();

    // Где искать: один файл, одна папка или все разрешённые папки.
    let singleFile: string | null = null;
    let roots: string[] = [];
    if (input && input.trim()) {
      const r = await resolveWithinRoots(input);
      if (!r.ok) return { ok: false, error: r.error };
      let isDir: boolean;
      try {
        isDir = (await fsp.stat(r.real)).isDirectory();
      } catch {
        return { ok: false, error: 'That path could not be read.' };
      }
      if (isDir) roots = [r.real];
      else singleFile = r.real;
    } else {
      roots = await getExistingRealRoots();
      if (roots.length === 0) {
        return {
          ok: false,
          error: 'No folders are allowed. Add one in Settings → Security → File access.',
        };
      }
    }

    const deadline = Date.now() + cfg.softTimeMs;
    const results: FileHits[] = [];
    let total = 0;
    let filesSearched = 0;
    let documentsSearched = 0;
    let skippedTooLarge = 0;
    let unreadable = 0;
    let capped = false;
    let outOfTime = false;
    let walkTruncated = false;

    /** Искать в одном файле; false — пора остановиться (лимит совпадений или времени). */
    const searchFile = async (file: string, text: string): Promise<boolean> => {
      const lines = text.split(/\r?\n/);
      const hits: LineHit[] = [];
      let found = 0;
      const room = Math.min(cfg.maxMatchesPerFile, cfg.maxMatches - total);
      for (let i = 0; i < lines.length; i++) {
        const at = lines[i].toLowerCase().indexOf(needle);
        if (at < 0) continue;
        found++;
        if (hits.length < room) {
          hits.push({ line: i + 1, text: snippet(lines[i], at, needle.length, cfg.snippetChars) });
        }
      }
      if (found > 0) {
        results.push({
          path: file,
          matches: hits,
          ...(found > hits.length ? { more: found - hits.length } : {}),
        });
        total += hits.length;
      }
      if (total >= cfg.maxMatches) {
        capped = true;
        return false;
      }
      return true;
    };

    if (singleFile) {
      const t = await searchableText(singleFile, ctx.signal);
      if ('skip' in t) return { ok: false, error: SINGLE_FILE_SKIP_ERROR[t.skip] };
      filesSearched = 1;
      if (t.document) documentsSearched = 1;
      await searchFile(singleFile, t.text);
    } else {
      const walk = await walkAllowed(roots, ctx.signal, async (e) => {
        if (!e.isFile) return true;
        if (Date.now() > deadline) {
          outOfTime = true;
          return false;
        }
        const t = await searchableText(e.path, ctx.signal);
        if ('skip' in t) {
          if (t.skip === 'too-large') skippedTooLarge++;
          else if (t.skip === 'unreadable') unreadable++;
          return true;
        }
        filesSearched++;
        if (t.document) documentsSearched++;
        return searchFile(e.path, t.text);
      });
      // Обход оборвался не по нашим лимитам, а по бюджету записей walkAllowed.
      walkTruncated = walk.truncated && !capped && !outOfTime;
    }

    const notes: string[] = [];
    if (capped) {
      notes.push(
        `Stopped after ${cfg.maxMatches} matching lines — use a more specific query or search in a specific file or folder.`,
      );
    }
    if (outOfTime) {
      notes.push(
        `Stopped after ${Math.round(cfg.softTimeMs / 1000)} seconds — showing what was found so far. Search in a specific folder or file to cover the rest.`,
      );
    }
    if (walkTruncated) {
      notes.push(
        'Not every folder was searched (too many files) — search in a specific folder or file.',
      );
    }
    if (results.length === 0 && !capped && !outOfTime && !walkTruncated) {
      notes.push(
        'No matches. Matching is literal — try a shorter fragment (for words with changing endings, the stem) or a different word.',
      );
    }
    if (skippedTooLarge > 0) notes.push(`${skippedTooLarge} file(s) were skipped as too large.`);
    if (unreadable > 0) {
      notes.push(`${unreadable} file(s) could not be read (corrupted or password-protected).`);
    }

    return {
      ok: true,
      query,
      results,
      filesSearched,
      documentsSearched,
      truncated: capped || outOfTime || walkTruncated,
      ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
    };
  },
});
