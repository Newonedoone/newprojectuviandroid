// ============================================
// NATIVE TOOL — copy_file (скопировать)
// ============================================
// Скопировать файл ИЛИ папку (рекурсивно) ВНУТРИ белого списка. На уровне ФС
// (`fs.cp`) — любой тип, без потерь. Граница и семантика назначения — как у move_file
// (источник + назначение внутри корней; dest = папка/полный путь). Занятое назначение
// НЕ перезатираем. risk `dangerous` (создаёт данные в ФС → подтверждение при `balanced`).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { resolveWithinRoots, resolveCopyMoveDest, samePath, isWithin } from '../../../fs-access';

export const copyFileTool = defineTool({
  name: 'copy_file',
  description:
    'Copy a file or folder within the folders the user has allowed. The destination can be an existing folder (the copy keeps the name) or a full new path. Both source and destination must be inside an allowed folder. Works for any file type and for folders (copied recursively). Will not overwrite something that already exists at the destination.',
  inputSchema: z.object({
    source: z
      .string()
      .min(1)
      .describe('Absolute path of the file or folder to copy. Must be inside an allowed folder.'),
    destination: z
      .string()
      .min(1)
      .describe(
        'Where to copy it: an existing folder (keeps the name) or a full new path. Must be inside an allowed folder.',
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Copying the file',
  execute: async ({ source, destination }) => {
    const src = await resolveWithinRoots(source);
    if (!src.ok) return { ok: false, error: src.error };
    const realSource = src.real;

    const dst = await resolveCopyMoveDest(destination, path.basename(realSource));
    if (!dst.ok) return { ok: false, error: dst.error };
    const target = dst.real;

    if (samePath(realSource, target)) {
      return { ok: false, error: 'The source and destination are the same.' };
    }
    if (dst.exists) {
      return {
        ok: false,
        error:
          'Something already exists at the destination — pick a different name or remove it first.',
      };
    }
    // Папку нельзя копировать внутрь себя/своего поддерева (бесконечная рекурсия).
    if (isWithin(realSource, target)) {
      return { ok: false, error: 'Cannot copy a folder into itself.' };
    }

    try {
      await fsp.cp(realSource, target, { recursive: true, force: false, errorOnExist: true });
    } catch {
      return { ok: false, error: 'Could not copy the item.' };
    }
    return { ok: true, from: realSource, to: target };
  },
});
