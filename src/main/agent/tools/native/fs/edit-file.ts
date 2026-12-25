// ============================================
// NATIVE TOOL — edit_file (точечная правка текстовых файлов и кода)
// ============================================
// Точечная замена old_text → new_text сохраняет непрочитанную часть файла,
// если read_file вернул только одну порцию.
//
// Граница — resolveWriteTarget (как у write_file: родитель внутри белого списка, симлинк и
// папка — отказ), файл обязан существовать. Только plain-text UTF-8: документы, бинарь и
// файлы в другой кодировке — отказ (перезапись строкой из неверно декодированных байт
// испортила бы файл целиком).
//
// Поиск фрагмента — по возрастающей мягкости, уровень берётся первый, где нашлось:
//   1. exact        — точное вхождение;
//   2. line-endings — переносы строк old_text приведены к стилю файла (\r\n ↔ \n);
//   3. indentation  — построчно, строки сравниваются без пробелов по краям (отступы,
//                     хвостовые пробелы);
//   4. whitespace   — построчно, вдобавок подряд идущие пробелы сведены к одному.
// Уникальность проверяется на каждом уровне (несколько мест без replace_all → ошибка с
// подсказкой расширить фрагмент). Заменяется РЕАЛЬНЫЙ найденный кусок файла. Переносы строк
// new_text приводятся к стилю файла — CRLF-файл остаётся CRLF.
// Построчные уровни (3–4) сравнивают строки целиком, с тем же числом строк и тем же текстом
// без пробелов, поэтому предохранитель OpenCode «найденный кусок заметно больше old_text»
// здесь не нужен по построению: он против якорных стратегий (совпадение по первой/последней
// строке), которых у нас нет. Пробельный old_text на построчных уровнях не ищем — он совпал
// бы с любыми пустыми строками.
// Отступы на построчных уровнях: если old_text начинается без отступа (модель скопировала
// строку с первого непробельного символа), отступ первой строки берётся из файла. Сдвиг
// остальных строк (модель срезала или добавила общий отступ) применяется к new_text, только
// если он одинаков у всех непустых строк фрагмента; табы против пробелов не угадываем.
// Без этого ответ модели с неверным отступом ломал бы Python/YAML.
//
// При balanced без постоянного разрешения показываем old_text и new_text
// в окне подтверждения. Отдельная фраза voice_note для правки не нужна.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWriteTarget } from '../../../fs-access';
import { looksBinary, OFFICE_DOC_EXT, RICH_DOC_EXT } from './read-file';

/** Уровень, на котором нашёлся фрагмент (см. шапку). */
type MatchLevel = 'exact' | 'line-endings' | 'indentation' | 'whitespace';

/** Сдвиг отступа для строк new_text: `{add:''}` — без изменений. */
type IndentShift = { add: string } | { remove: string };

/** Найденный кусок файла [start, end). Поля отступа — только у построчных уровней. */
interface Match {
  start: number;
  end: number;
  /** Отступ первой строки сохранён из файла (old_text начинался без отступа). */
  keepFirstIndent?: boolean;
  /** Общий сдвиг отступа остальных строк new_text. */
  shift?: IndentShift;
}

/** Строка файла: [start, end) без перевода строки, next — начало следующей строки. */
interface LineSpan {
  start: number;
  end: number;
  next: number;
}

/** Все неперекрывающиеся вхождения. */
function findAll(haystack: string, needle: string): Match[] {
  const out: Match[] = [];
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + needle.length)) {
    out.push({ start: i, end: i + needle.length });
  }
  return out;
}

/** Преобладающий стиль переносов строк файла. */
function detectEol(s: string): '\r\n' | '\n' {
  const crlf = s.split('\r\n').length - 1;
  const lf = s.split('\n').length - 1 - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

function splitLines(s: string): LineSpan[] {
  const out: LineSpan[] = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\n') {
      out.push({ start, end: i > start && s[i - 1] === '\r' ? i - 1 : i, next: i + 1 });
      start = i + 1;
    }
  }
  out.push({ start, end: s.length, next: s.length });
  return out;
}

function leadingWs(s: string): string {
  return /^[ \t]*/.exec(s)?.[0] ?? '';
}

/** Сдвиг от отступа old_text к отступу файла; несовместимые (табы против пробелов) → null. */
function indentShift(fileIndent: string, oldIndent: string): IndentShift | null {
  if (fileIndent.startsWith(oldIndent)) return { add: fileIndent.slice(oldIndent.length) };
  if (oldIndent.startsWith(fileIndent)) return { remove: oldIndent.slice(fileIndent.length) };
  return null;
}

function sameShift(a: IndentShift, b: IndentShift): boolean {
  return 'add' in a && 'add' in b
    ? a.add === b.add
    : 'remove' in a && 'remove' in b && a.remove === b.remove;
}

/**
 * Построчный поиск: окно из N строк файла, где каждая строка после `norm` равна строке
 * old_text. Перевод строки в конце old_text — часть фрагмента (захватываем и в файле).
 */
function findByLines(content: string, oldText: string, norm: (line: string) => string): Match[] {
  const oldLines = oldText.split(/\r?\n/);
  const trailingNewline = oldLines.length > 1 && oldLines[oldLines.length - 1] === '';
  if (trailingNewline) oldLines.pop();
  const target = oldLines.map(norm);
  const lines = splitLines(content);
  const lineText = (k: number): string => content.slice(lines[k].start, lines[k].end);
  const normLines = lines.map((_, k) => norm(lineText(k)));

  const out: Match[] = [];
  for (let i = 0; i + target.length <= lines.length; i++) {
    let hit = true;
    for (let j = 0; j < target.length && hit; j++) hit = normLines[i + j] === target[j];
    if (!hit) continue;

    const keepFirstIndent = leadingWs(oldLines[0]) === '';
    // Сдвиг — по непустым строкам (первая не в счёт, если её отступ берём из файла);
    // применяем, только если у всех одинаковый.
    let shift: IndentShift | null | undefined;
    for (let j = keepFirstIndent ? 1 : 0; j < oldLines.length && shift !== null; j++) {
      if (oldLines[j].trim() === '') continue;
      const s = indentShift(leadingWs(lineText(i + j)), leadingWs(oldLines[j]));
      if (shift === undefined) shift = s;
      else if (shift && (!s || !sameShift(shift, s))) shift = null;
    }

    const last = lines[i + target.length - 1];
    out.push({
      start: lines[i].start + (keepFirstIndent ? leadingWs(lineText(i)).length : 0),
      end: trailingNewline ? last.next : last.end,
      keepFirstIndent,
      ...(shift ? { shift } : {}),
    });
    i += target.length - 1; // вхождения не перекрываются
  }
  return out;
}

/** Найти фрагмент по уровням мягкости; первый уровень с совпадениями выигрывает. */
function findMatches(
  content: string,
  oldText: string,
  eol: string,
): { level: MatchLevel; matches: Match[] } | null {
  const exact = findAll(content, oldText);
  if (exact.length > 0) return { level: 'exact', matches: exact };

  const converted = oldText.replace(/\r?\n/g, eol);
  if (converted !== oldText) {
    const m = findAll(content, converted);
    if (m.length > 0) return { level: 'line-endings', matches: m };
  }

  if (oldText.trim() === '') return null;
  const trimmed = findByLines(content, oldText, (l) => l.trim());
  if (trimmed.length > 0) return { level: 'indentation', matches: trimmed };
  const collapsed = findByLines(content, oldText, (l) => l.trim().replace(/\s+/g, ' '));
  if (collapsed.length > 0) return { level: 'whitespace', matches: collapsed };
  return null;
}

/** Текст замены для найденного куска: поправка отступов (построчные уровни) + переносы файла. */
function replacementFor(newText: string, m: Match, eol: string): string {
  const lines = newText.replace(/\r\n/g, '\n').split('\n');
  return lines
    .map((line, k) => {
      if (k === 0 && m.keepFirstIndent) return line.replace(/^[ \t]+/, '');
      if (!m.shift || line.trim() === '') return line;
      if ('add' in m.shift) return m.shift.add + line;
      return line.startsWith(m.shift.remove) ? line.slice(m.shift.remove.length) : line;
    })
    .join(eol);
}

/** Номер строки (с 1) для позиции в тексте. */
function lineAt(s: string, pos: number): number {
  let n = 1;
  for (let i = 0; i < pos; i++) if (s[i] === '\n') n++;
  return n;
}

const LEVEL_NOTE: Record<Exclude<MatchLevel, 'exact'>, string> = {
  'line-endings': 'old_text matched after adjusting line endings.',
  indentation:
    'old_text did not match exactly; it matched ignoring indentation and trailing spaces.',
  whitespace: 'old_text did not match exactly; it matched ignoring differences in spaces.',
};

export const editFileTool = defineTool({
  name: 'edit_file',
  description:
    "Change part of an existing TEXT file inside a folder the user has allowed by replacing a fragment: old_text is replaced with new_text, the rest of the file stays untouched. Use it to change a line, a value or a block in notes, markdown, code or config files. First read the relevant lines with read_file, then copy old_text exactly as it is in the file — WITHOUT the line numbers that read_file adds. old_text must match exactly one place: include a few neighbouring lines if needed to make it unique, or set replace_all to change every occurrence. If the user's request could apply to several places (for example, the same setting appears in two sections), ask the user which one they mean before editing — unless they asked to change all of them. To create a new file or rewrite a whole file, use write_file. For plain-text files only — not PDFs, Word documents or images. This changes the user's files.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path of the file to edit. Must be inside an allowed folder.'),
    old_text: z
      .string()
      .min(1)
      .describe(
        'The exact text to replace, copied from the file (without read_file line numbers).',
      ),
    new_text: z.string().describe('The text to put in its place (empty to delete the fragment).'),
    replace_all: z
      .boolean()
      .optional()
      .describe(
        'Replace every occurrence of old_text instead of requiring exactly one. Default: false.',
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Editing the file',
  execute: async ({ path: input, old_text: oldText, new_text: newText, replace_all }, ctx) => {
    const cfg = CFG.tools.fs;
    if (oldText === newText) {
      return {
        ok: false,
        error: 'old_text and new_text are the same — there is nothing to change.',
      };
    }

    const r = await resolveWriteTarget(input);
    if (!r.ok) return { ok: false, error: r.error };
    if (!r.exists) {
      return {
        ok: false,
        error: 'That file does not exist. To create a new file, use write_file.',
      };
    }

    const ext = path.extname(r.real).toLowerCase();
    if (ext === '.pdf' || ext === '.docx' || OFFICE_DOC_EXT.has(ext) || RICH_DOC_EXT.has(ext)) {
      return {
        ok: false,
        error: `edit_file works only with plain-text files (notes, code, config) — ${ext} documents cannot be edited.`,
      };
    }

    let stat: import('node:fs').Stats;
    try {
      stat = await fsp.stat(r.real);
    } catch {
      return { ok: false, error: 'That file could not be read.' };
    }
    if (stat.size > cfg.maxFileBytes) {
      return {
        ok: false,
        error: `That file is too large to edit (${stat.size} bytes; limit ${cfg.maxFileBytes}).`,
      };
    }

    let buf: Buffer;
    try {
      buf = await fsp.readFile(r.real, { signal: ctx.signal });
    } catch {
      return { ok: false, error: 'That file could not be read.' };
    }
    if (looksBinary(buf, cfg.binarySniffBytes)) {
      return { ok: false, error: 'This looks like a binary file, not text — it cannot be edited.' };
    }
    const content = buf.toString('utf8');
    // Невалидный UTF-8 (cp1251 и т.п.) при декодировании превращается в U+FFFD — запись
    // такой строки испортила бы файл целиком. Валидный (в том числе с BOM) переживает круг.
    if (!Buffer.from(content, 'utf8').equals(buf)) {
      return {
        ok: false,
        error:
          'This file is not in UTF-8 encoding — editing it could corrupt it, so it was left unchanged.',
      };
    }

    const eol = detectEol(content);
    const found = findMatches(content, oldText, eol);
    if (!found) {
      return {
        ok: false,
        error:
          'old_text was not found in the file. Read the relevant lines again with read_file and copy the fragment exactly as it is in the file — without the line numbers.',
      };
    }
    const { level, matches } = found;
    if (matches.length > 1 && !replace_all) {
      return {
        ok: false,
        error: `old_text matches ${matches.length} places in the file. Include more neighbouring lines so it matches only one place, or set replace_all to true to change all of them. If it is unclear which place the user means, ask them before editing.`,
      };
    }

    // Замены с конца — позиции более ранних совпадений не сдвигаются.
    let result = content;
    for (let k = matches.length - 1; k >= 0; k--) {
      const m = matches[k];
      result = result.slice(0, m.start) + replacementFor(newText, m, eol) + result.slice(m.end);
    }

    try {
      await fsp.writeFile(r.real, result, { encoding: 'utf8', signal: ctx.signal });
    } catch {
      return { ok: false, error: 'Could not write the file.' };
    }

    if (level !== 'exact') {
      console.log(
        `[Agent][tool] edit_file: fuzzy match (${level}), ${matches.length} replacement(s)`,
      );
    }
    // Где правка в НОВОМ файле (первая замена; более ранних замен нет — её позиция не
    // сдвинулась) — чтобы перечитать её read_file при нужде.
    const startLine = lineAt(content, matches[0].start);
    const firstReplacement = replacementFor(newText, matches[0], eol).replace(/\r?\n$/, '');
    return {
      ok: true,
      path: r.real,
      replacements: matches.length,
      startLine,
      endLine: startLine + firstReplacement.split('\n').length - 1,
      ...(level !== 'exact' ? { note: LEVEL_NOTE[level] } : {}),
    };
  },
});
