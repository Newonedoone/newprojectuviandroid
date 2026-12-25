// ============================================
// NATIVE TOOL — delete_file (в корзину)
// ============================================
// Переместить ОДИН файл В КОРЗИНУ (не безвозвратно) ВНУТРИ белого списка (граница —
// resolveWriteTarget: проверка по родителю + анти-побег через симлинки; директории не
// трогаем). Electron `shell.trashItem` — КРОССПЛАТФОРМЕННО (macOS Trash, Windows Recycle
// Bin, Linux XDG-корзина), без OS-веток; файл восстановим из корзины (мягче, чем unlink).
//
// При balanced запрашиваем подтверждение, если нет постоянного разрешения.

import { shell } from 'electron';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { resolveWriteTarget } from '../../../fs-access';

export const deleteFileTool = defineTool({
  name: 'delete_file',
  description:
    'Move a single file to the trash (recycle bin). It goes to the trash and stays recoverable from there — it is not permanently erased. Only files inside a folder the user has allowed; does not delete folders. The path must be inside an allowed folder.',
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe(
        'Absolute path of the file to move to the trash. Must be inside an allowed folder.',
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Moving the file to the trash',
  execute: async ({ path: input }) => {
    const r = await resolveWriteTarget(input);
    if (!r.ok) return { ok: false, error: r.error };
    if (!r.exists) return { ok: false, error: 'No such file to delete.' };

    try {
      // Кроссплатформенно: macOS Trash / Windows Recycle Bin / Linux XDG-корзина.
      await shell.trashItem(r.real);
    } catch (e) {
      console.warn(
        `[Agent][tool] delete_file: trashItem failed:`,
        e instanceof Error ? e.message : e,
      );
      return { ok: false, error: 'Could not move the file to the trash.' };
    }
    return { ok: true, trashed: r.real };
  },
});
