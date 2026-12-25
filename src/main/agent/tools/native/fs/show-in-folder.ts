// ============================================
// NATIVE TOOL — show_in_folder
// ============================================
// Подсветить файл/папку в системном файловом менеджере (Finder/Explorer/…) —
// `shell.showItemInFolder` (кроссплатформенно, без OS-веток). Путь должен существовать
// и быть внутри разрешённых папок (resolveWithinRoots). Показываем расположение
// объекта в файловом менеджере. За открытие самого объекта отвечает open_path.

import { shell } from 'electron';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { resolveWithinRoots } from '../../../fs-access';

export const showInFolderTool = defineTool({
  name: 'show_in_folder',
  description:
    'Reveal a file or folder in the system file manager (Finder/Explorer), highlighting it in its containing folder. Use when the user asks to show where something is. The path must be inside an allowed folder.',
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path of the file or folder to reveal. Must be inside an allowed folder.'),
  }),
  risk: 'safe',
  speakLabel: 'Showing it in the file manager',
  execute: async ({ path: input }) => {
    const r = await resolveWithinRoots(input);
    if (!r.ok) return { ok: false, error: r.error };
    // Синхронный fire-and-forget: открывает проводник и подсвечивает элемент.
    shell.showItemInFolder(r.real);
    return { ok: true, revealed: r.real };
  },
});
