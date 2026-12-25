// ============================================
// NATIVE TOOL — move_file (переместить/переименовать)
// ============================================
// Переместить/переименовать файл ИЛИ папку ВНУТРИ белого списка. На уровне ФС
// (`fs.rename`, фолбэк copy+rm для другого тома) — работает с ЛЮБЫМ типом (байты не
// идут через модель, без потерь/порчи форматов). Граница: и источник, и назначение
// внутри разрешённых корней (resolveWithinRoots + resolveCopyMoveDest). Назначение —
// существующая папка (внутрь под именем источника) или полный путь (новое имя).
// Занятое назначение НЕ перезатираем (отказ). risk `dangerous` (перемещение мутирует
// данные → подтверждение при `balanced`).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { resolveWithinRoots, resolveCopyMoveDest, samePath, isWithin } from '../../../fs-access';

export const moveFileTool = defineTool({
  name: 'move_file',
  description:
    'Move or rename a file or folder within the folders the user has allowed. The destination can be an existing folder (the item keeps its name) or a full new path (to rename). Both source and destination must be inside an allowed folder. Works for any file type and for folders. Will not overwrite something that already exists at the destination.',
  inputSchema: z.object({
    source: z
      .string()
      .min(1)
      .describe('Absolute path of the file or folder to move. Must be inside an allowed folder.'),
    destination: z
      .string()
      .min(1)
      .describe(
        'Where to move it: an existing folder (keeps the name) or a full new path (to rename). Must be inside an allowed folder.',
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Moving the file',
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
    // Папку нельзя переместить внутрь себя/своего поддерева.
    if (isWithin(realSource, target)) {
      return { ok: false, error: 'Cannot move a folder into itself.' };
    }

    try {
      await fsp.rename(realSource, target);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'EXDEV') {
        // Другой том: rename невозможен — копируем рекурсивно и удаляем источник.
        try {
          await fsp.cp(realSource, target, { recursive: true, force: false, errorOnExist: true });
          await fsp.rm(realSource, { recursive: true, force: true });
        } catch {
          return { ok: false, error: 'Could not move across volumes.' };
        }
      } else {
        return { ok: false, error: 'Could not move the item.' };
      }
    }
    return { ok: true, from: realSource, to: target };
  },
});
