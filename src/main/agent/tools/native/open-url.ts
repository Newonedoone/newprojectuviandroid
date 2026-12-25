// ============================================
// NATIVE TOOL — open_url
// ============================================
// Открываем только HTTP(S)-адреса в системном браузере через shell.openExternal.
// При политике balanced для этого достаточно уровня safe.

import { shell } from 'electron';
import { z } from 'zod';
import { defineTool } from '../registry';

export const openUrlTool = defineTool({
  name: 'open_url',
  description:
    "Open a URL in the user's default web browser. Use when the user asks to open a website or link.",
  inputSchema: z.object({
    url: z.string().url().describe('Absolute URL to open, including the https:// scheme.'),
  }),
  risk: 'safe',
  speakLabel: 'Opening the link',
  execute: async ({ url }) => {
    // Допускаем только web-схемы — shell.openExternal умеет и mailto:/file:, но
    // здесь сознательно ограничиваемся http(s) (остальное — отдельные инструменты).
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, error: 'Invalid URL' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http(s) URLs are allowed' };
    }
    await shell.openExternal(url);
    return { ok: true, opened: url };
  },
});
