// ============================================
// NATIVE TOOL — create_folder
// ============================================
// Создать папку ВНУТРИ белого списка. Закрывает дыру файлового блока: move/copy/write
// есть, а создать папку назначения было нечем. Песочница: РОДИТЕЛЬ должен существовать и
// лежать внутри разрешённого корня (realpath + isWithin из fs-access). Существующая папка
// по этому пути → идемпотентный успех; существующий ФАЙЛ с тем же именем → отказ.
// Кроссплатформенно (Node `fs.mkdir`), без OS-веток. risk `sensitive` (создание, не
// деструктивно → при `balanced` подтверждение).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { getExistingRealRoots, isWithin, normalizeInputPath } from '../../../fs-access';

export const createFolderTool = defineTool({
  name: 'create_folder',
  description:
    'Create a new folder inside a folder the user has allowed. The parent folder must already exist and be inside an allowed folder. If the folder already exists, nothing is created and the result has created:false — in that case tell the user it already exists rather than saying you created it.',
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe(
        'Absolute path of the folder to create. Its parent must be inside an allowed folder.',
      ),
  }),
  risk: 'sensitive',
  speakLabel: 'Creating a folder',
  execute: async ({ path: input }) => {
    // Единая нормализация fs-границы: тильда + запрет относительных путей.
    const n = normalizeInputPath(input ?? '');
    if (!n.ok) return { ok: false, error: n.error };
    const abs = n.abs;
    const base = path.basename(abs);
    if (!base || base === '.' || base === '..') return { ok: false, error: 'Invalid folder path.' };

    // Родитель должен существовать (realpath раскрывает симлинки) и быть внутри корня.
    let realParent: string;
    try {
      realParent = await fsp.realpath(path.dirname(abs));
    } catch {
      return { ok: false, error: 'The parent folder does not exist.' };
    }

    const roots = await getExistingRealRoots();
    if (roots.length === 0) {
      return {
        ok: false,
        error: 'No folders are allowed. Add one in Settings → Security → File access.',
      };
    }
    if (!roots.some((r) => isWithin(r, realParent))) {
      return {
        ok: false,
        error:
          'That path is outside the allowed folders. Add its folder in Settings → Security → File access.',
      };
    }

    const target = path.join(realParent, base);

    // Уже что-то есть по этому пути? created:false — чтобы модель НЕ говорила «создал».
    try {
      const lst = await fsp.lstat(target);
      if (lst.isDirectory()) {
        return {
          ok: true,
          created: false,
          path: target,
          note: 'A folder with that name already exists — nothing was created.',
        };
      }
      return { ok: false, error: 'A file with that name already exists.' };
    } catch {
      // не существует — создаём
    }

    try {
      await fsp.mkdir(target, { recursive: true });
    } catch {
      return { ok: false, error: 'Could not create the folder.' };
    }
    return { ok: true, created: true, path: target, note: 'Folder created.' };
  },
});
