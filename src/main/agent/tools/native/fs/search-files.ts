// ============================================
// NATIVE TOOL — search_files (поиск по ИМЕНИ)
// ============================================
// Найти файлы/папки по имени ВНУТРИ белого списка (или в заданной разрешённой папке).
// Только по имени: матч устойчив к РАЗДЕЛИТЕЛЯМ и регистру (запрос и имя нормализуются
// до букв/цифр) — так «MDFiles», «md files», «md-files» одинаково находят `md_files`,
// модели не нужно перебирать варианты. БЕЗ fuzzy/опечаток (ложное срабатывание хуже
// промаха). Поиск по СОДЕРЖИМОМУ — отдельный тул search_in_files: другие правила
// совпадения (буквальная подстрока) и другая форма ответа; описание отсылает к нему —
// в живой проверке модель звала search_files с именем метода, ожидая поиск внутри файла.
//
// Обход — общий walkAllowed (fs/walk.ts): BFS, без «тяжёлых» папок, без симлинков. risk
// `sensitive`; слушает ctx.signal (Stop/таймаут).

import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWithinRoots, getExistingRealRoots } from '../../../fs-access';
import { walkAllowed } from './walk';

interface Found {
  name: string;
  path: string;
  type: 'file' | 'dir';
}

export const searchFilesTool = defineTool({
  name: 'search_files',
  description:
    'Find files and folders by name inside the folders the user has allowed. Use to locate something when you do not know its exact path (e.g. "find my resume"). Matching is case-insensitive and ignores spaces, underscores, hyphens and dots, so "MDFiles", "md files" and "md-files" all find a folder named "md_files" — pass the name the way the user said it, you do not need to try spelling variations. Returns matching paths, which you can then read with read_file. This searches NAMES only — to find text inside files (a word, a function, a setting), use search_in_files.',
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .describe(
        'Name (or part of it) to look for; matching ignores case and separators (spaces, underscores, hyphens, dots).',
      ),
    dir: z
      .string()
      .optional()
      .describe(
        'Leave empty to search ALL allowed folders (recommended). Only set this to a folder you already know is allowed; do not guess a parent path like "/Users" or a drive root — it will be rejected as outside the allowed folders.',
      ),
  }),
  risk: 'sensitive',
  speakLabel: 'Searching your files',
  voiceNote: true, // обход файлов может занимать секунды — проговаривание
  execute: async ({ query, dir }, ctx) => {
    const cfg = CFG.tools.fs.search;
    // Совпадение по «похожему имени», устойчивое к РАЗДЕЛИТЕЛЯМ и регистру. И запрос, и
    // имя нормализуем, отбрасывая всё кроме букв/цифр (Unicode — кириллица сохраняется):
    // запрос бьём на токены по тем же границам, имя схлопываем в сплошную строку. Матч —
    // если КАЖДЫЙ токен есть подстрокой в нормализованном имени. Тогда «MDFiles», «md files»,
    // «md-files», «md_files» одинаково находят `md_files` — модели не нужно перебирать варианты.
    // Сознательно БЕЗ fuzzy/опечаток: для агента, действующего по результату, ложное
    // срабатывание хуже промаха.
    const tokens = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    if (tokens.length === 0) return { ok: false, error: 'Search query is empty.' };
    const matches = (name: string): boolean => {
      const norm = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      return tokens.every((t) => norm.includes(t));
    };

    // Корни поиска: конкретная разрешённая папка (если задана) или все разрешённые.
    let roots: string[];
    if (dir && dir.trim()) {
      const r = await resolveWithinRoots(dir);
      if (!r.ok) return { ok: false, error: r.error };
      roots = [r.real];
    } else {
      roots = await getExistingRealRoots();
      if (roots.length === 0) {
        return {
          ok: false,
          error: 'No folders are allowed. Add one in Settings → Security → File access.',
        };
      }
    }

    const results: Found[] = [];
    const walk = await walkAllowed(roots, ctx.signal, (e) => {
      if (!matches(e.name)) return true;
      results.push({ name: e.name, path: e.path, type: e.isDir ? 'dir' : 'file' });
      return results.length < cfg.maxResults;
    });

    return {
      ok: true,
      query,
      results,
      truncated: walk.truncated,
      scanned: walk.scanned,
      skippedDirs: walk.skippedDirs,
    };
  },
});
