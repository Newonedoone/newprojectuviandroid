// ============================================
// NATIVE TOOL — list_dir
// ============================================
// Список содержимого директории ВНУТРИ белого списка (граница — resolveWithinRoots).
// Возвращает имена + тип (file/dir), папки выше файлов, лимит maxListEntries (голосовая
// компактность). Не рекурсивный (для поиска вглубь — search_files), симлинки не
// раскрываем. risk `sensitive` (как все ФС-инструменты).

import { promises as fsp } from 'node:fs';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWithinRoots } from '../../../fs-access';

export const listDirTool = defineTool({
  name: 'list_dir',
  description:
    "List the files and subfolders in a folder the user has allowed. Use to see what's in a folder (e.g. Desktop or Downloads). Returns each entry's name and whether it is a file or a folder. The path must be inside an allowed folder.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path to the folder to list. Must be inside an allowed folder.'),
  }),
  risk: 'sensitive',
  speakLabel: 'Looking in the folder',
  execute: async ({ path: input }) => {
    const cfg = CFG.tools.fs;

    const r = await resolveWithinRoots(input);
    if (!r.ok) return { ok: false, error: r.error };

    let dirents: import('node:fs').Dirent[];
    try {
      dirents = await fsp.readdir(r.real, { withFileTypes: true });
    } catch {
      return { ok: false, error: 'That folder could not be read (is it a folder?).' };
    }

    const entries = dirents.map((d) => ({
      name: d.name,
      type: d.isDirectory() ? 'dir' : d.isFile() ? 'file' : 'other',
    }));
    // Папки выше файлов, внутри группы — по алфавиту.
    entries.sort(
      (a, b) =>
        (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name),
    );

    const total = entries.length;
    return {
      ok: true,
      path: r.real,
      total,
      truncated: total > cfg.maxListEntries,
      entries: entries.slice(0, cfg.maxListEntries),
    };
  },
});
