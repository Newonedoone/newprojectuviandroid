// ============================================
// NATIVE TOOLS — clipboard_read / clipboard_write
// ============================================
// Буфер обмена ОС: прочитать/записать. Electron `clipboard` — кроссплатформенно, без
// OS-веток (работает в main как есть).
//
// `clipboard_read` определяет, ЧТО реально лежит в буфере:
//   - ТЕКСТ → возвращаем текст (усечённо);
//   - КАРТИНКА (сырой битмап — скриншот / «Copy Image») → в vision-стэш, как read_image;
//   - иначе пусто.
// ВАЖНО: скопированный ФАЙЛ в буфере — это ССЫЛКА (путь), а НЕ байты, и путь
// OS-специфичен/ненадёжен → файловой ветки тут НЕТ (path-free).
// Кейс «прочитать скопированный файл» закрывается через read_file по имени/пути.
//
// Оба `risk: sensitive`: clipboard_read отдаёт содержимое буфера (возможно приватное)
// провайдеру; clipboard_write перезаписывает буфер. При `balanced` — окно подтверждения,
// можно «Allow always». Голосовая специфика: текст усекаем (`truncate`), картинку
// даунскейлим (общий хелпер vision-стэша).

import { clipboard } from 'electron';
import { z } from 'zod';
import { defineTool } from '../registry';
import { AGENT_CONFIG as CFG } from '../../config';
import { truncate } from './search/shared';
import { stashNativeImage } from './vision-stash';

// Маркеры форматов «в буфере файл(ы)» по ОС (macOS public.file-url/NSFilenames…,
// Windows CF_HDROP/FileName, Linux text/uri-list/gnome-copied-files). Нам НЕ нужен путь —
// только понять, что это файл, а не текст/картинка-контент. Иначе имя файла (которое ОС
// кладёт в буфер как plain-text) выдаётся за «скопированный текст» — это и был баг.
const FILE_FORMAT_HINTS = ['file-url', 'filename', 'uri-list', 'cf_hdrop', 'gnome-copied-files'];

/** В буфере лежит файл-ссылка (а не контент)? Детект по доступным форматам. */
function clipboardHasFileReference(): boolean {
  return clipboard.availableFormats().some((f) => {
    const lf = f.toLowerCase();
    return FILE_FORMAT_HINTS.some((h) => lf.includes(h));
  });
}

export const clipboardReadTool = defineTool({
  name: 'clipboard_read',
  description:
    'Read what is on the system clipboard. Distinguishes three cases: copied TEXT (returned as text); a copied IMAGE in raw form, e.g. a screenshot or "copy image" (you can see it on a vision-capable model); or a copied FILE (reported by name — a file is only a reference in the clipboard, not its content, so to read it find it with search_files and read it with read_file/read_image). Use when the user asks what they copied or to work with it.',
  inputSchema: z.object({}),
  risk: 'sensitive',
  speakLabel: 'Reading the clipboard',
  execute: async (_input, ctx) => {
    // 0. Скопирован ФАЙЛ? В буфере это ссылка (+ часто имя как plain-text), а не байты.
    // Сообщаем как про файл (с именем), НЕ выдавая имя файла за «текст».
    if (clipboardHasFileReference()) {
      const name = clipboard.readText().trim(); // на macOS — имя файла; иначе может быть пусто
      return {
        ok: true,
        kind: 'file',
        name: name || undefined,
        note: name
          ? `A file is copied to the clipboard: "${name}". Its content is not in the clipboard — to read it, find it with search_files and read it with read_file (or read_image if it is an image).`
          : 'A file is copied to the clipboard (its content is not in the clipboard). Ask the user for its name, then read it with read_file.',
      };
    }

    // 1. Текст (самый частый кейс).
    const text = clipboard.readText();
    if (text.trim()) {
      const max = CFG.tools.clipboard.readMaxChars;
      return {
        ok: true,
        kind: 'text',
        text: truncate(text, max),
        truncated: text.length > max,
        length: text.length,
      };
    }

    // 2. Сырая картинка в буфере (без пути — скриншот / «Copy Image»). В vision-стэш —
    // её подложит prepareStep, как у read_image/take_screenshot.
    const img = clipboard.readImage();
    if (!img.isEmpty()) {
      if (!ctx.vision) {
        return {
          ok: true,
          kind: 'image',
          note: 'There is an image on the clipboard, but the current model cannot view images.',
        };
      }
      const { width, height } = stashNativeImage(ctx.toolCallId, img, 'Image from the clipboard:');
      return {
        ok: true,
        kind: 'image',
        note: 'There is an image on the clipboard.',
        width,
        height,
      };
    }

    // 3. Ничего читаемого. Возможно, скопирован файл — его содержимого в буфере нет.
    return {
      ok: true,
      empty: true,
      note: 'The clipboard has no text or image. If you copied a file, tell me its name or path and I can read it with read_file.',
    };
  },
});

export const clipboardWriteTool = defineTool({
  name: 'clipboard_write',
  description:
    'Write text to the system clipboard so the user can paste it elsewhere. Use when the user asks to copy something to their clipboard.',
  inputSchema: z.object({
    text: z.string().min(1).describe('The text to place on the clipboard.'),
  }),
  risk: 'sensitive',
  speakLabel: 'Copying to the clipboard',
  execute: async ({ text }) => {
    if (!text.trim()) {
      return { ok: false, error: 'Nothing to copy (empty text).' };
    }
    clipboard.writeText(text);
    // Содержимое уже в args вызова — в результат не дублируем (компактность TTS),
    // подтверждаем только успех и длину.
    return { ok: true, length: text.length };
  },
});
