// ============================================
// NATIVE TOOL — write_file (запись текстовых файлов)
// ============================================
// Создать/перезаписать/дописать ТЕКСТОВЫЙ файл ВНУТРИ белого списка (граница —
// resolveWriteTarget из agent/fs-access: проверка по родительской папке, т.к. при
// create цели ещё нет; анти-побег через симлинки). Только plain-text: in-place правка
// pdf/docx нереальна (контейнерные форматы), генерация новых — отдельная фича.
//
// Запись может уничтожить данные. При balanced требуется подтверждение,
// если пользователь не выдал постоянное разрешение на write_file.
//
// Страховка overwrite: файл длиннее одной порции read_file (tools.fs.maxFileChars)
// модель целиком прочитать за раз не могла — перезапись срезала бы непрочитанное. Такой
// overwrite отклоняется с подсказкой edit_file (точечная правка). Одна проверка размера вместо
// учёта «прочитан ли файл в сессии».

import { promises as fsp } from 'node:fs';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWriteTarget } from '../../../fs-access';

/**
 * Число байтов UTF-8 ограничивает длину строки сверху. Если размер уже
 * укладывается в maxChars, достаточно этой оценки. Файлы больше maxBytes
 * не читаем и возвращаем null, чтобы запретить перезапись.
 */
async function fileChars(file: string, maxChars: number, maxBytes: number): Promise<number | null> {
  const { size } = await fsp.stat(file);
  if (size <= maxChars) return size;
  if (size > maxBytes) return null;
  return (await fsp.readFile(file, 'utf8')).length;
}

export const writeFileTool = defineTool({
  name: 'write_file',
  description:
    "Create or modify a TEXT file inside a folder the user has allowed. mode 'create' (default) makes a new file and fails if it already exists; 'overwrite' replaces the whole file; 'append' adds to the end. To change only part of an existing file, use edit_file instead — use 'overwrite' only to rewrite a file completely. For plain-text files only (notes, markdown, CSV, code) — not PDFs, Word or images. The destination folder must already exist and be inside an allowed folder. This changes the user's files.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path of the file to write. Its folder must be inside an allowed folder.'),
    content: z.string().describe('The text content to write.'),
    mode: z
      .enum(['create', 'overwrite', 'append'])
      .optional()
      .describe(
        "How to write: 'create' (default — fails if the file already exists), 'overwrite' (replace contents), or 'append' (add to the end).",
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Writing a file',
  execute: async ({ path: input, content, mode }, ctx) => {
    const m = mode ?? 'create';

    const r = await resolveWriteTarget(input);
    if (!r.ok) return { ok: false, error: r.error };

    if (m === 'create' && r.exists) {
      return {
        ok: false,
        error:
          'A file already exists there. Use edit_file to change part of it, mode "overwrite" to replace it entirely, or "append" to add to it.',
      };
    }

    if (m === 'overwrite' && r.exists) {
      const cfg = CFG.tools.fs;
      let chars: number | null;
      try {
        chars = await fileChars(r.real, cfg.maxFileChars, cfg.maxFileBytes);
      } catch {
        return { ok: false, error: 'Could not read the existing file.' };
      }
      if (chars === null || chars > cfg.maxFileChars) {
        return {
          ok: false,
          error: `That file is too long to overwrite (${chars === null ? 'over ' + cfg.maxFileBytes + ' bytes' : chars + ' characters'}; more than one read_file can show), so parts of it you have not read would be lost. Use edit_file to change the part you need.`,
        };
      }
    }

    try {
      if (m === 'append') {
        await fsp.appendFile(r.real, content);
      } else {
        // create | overwrite. wx у create — атомарный отказ, если файл появился между
        // проверкой и записью (TOCTOU); overwrite — обычный flag 'w' (создаст/заменит).
        await fsp.writeFile(r.real, content, {
          signal: ctx.signal,
          ...(m === 'create' ? { flag: 'wx' } : {}),
        });
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'EEXIST') {
        return { ok: false, error: 'A file already exists there.' };
      }
      return { ok: false, error: 'Could not write the file.' };
    }

    let totalBytes = 0;
    try {
      totalBytes = (await fsp.stat(r.real)).size;
    } catch {
      /* размер не критичен для ответа */
    }
    return {
      ok: true,
      path: r.real,
      mode: m,
      bytesWritten: Buffer.byteLength(content),
      totalBytes,
    };
  },
});
