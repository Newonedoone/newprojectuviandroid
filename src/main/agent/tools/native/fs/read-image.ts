// ============================================
// NATIVE TOOL — read_image (зрение по файлу)
// ============================================
// Прочитать картинку-файл ВНУТРИ белого списка и «показать» её мультимодальной LLM —
// тем же механизмом, что take_screenshot: кладём кадр в общий vision-стэш, возвращаем
// короткий текст, а loop.ts (visionPrepareStep) подкладывает картинку в следующий шаг
// user-сообщением. capability: 'vision' → инструмент доступен ТОЛЬКО мультимодальному
// провайдеру (supportsVision); на остальных его просто нет (read_file откажет в картинке
// как в бинаре). risk: sensitive — картинка уходит провайдеру (приватность).
//
// Даунскейл через Electron nativeImage (≤ MAX_EDGE → JPEG) — контроль токенов, как у
// скриншота. Форматы, которые nativeImage не декодит (часто webp/gif/bmp), отдаём
// сырыми байтами с mediaType по расширению — мультимодальные провайдеры их принимают.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { nativeImage } from 'electron';
import { z } from 'zod';
import { defineTool } from '../../registry';
import { AGENT_CONFIG as CFG } from '../../../config';
import { resolveWithinRoots } from '../../../fs-access';
import { stashImage, stashNativeImage } from '../vision-stash';

// Поддерживаемые расширения картинок → MIME (для сырого фолбэка, когда nativeImage
// не смог декодировать формат). Этим же набором валидируем вход.
const IMAGE_MEDIA: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export const readImageTool = defineTool({
  name: 'read_image',
  description:
    'Look at an image file (png, jpg, webp, gif, bmp) inside a folder the user has allowed, so you can see it and describe it or answer questions about it. Use this for image files; for text files use read_file. The path must be inside an allowed folder.',
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .describe('Absolute path to the image file. Must be inside an allowed folder.'),
  }),
  risk: 'sensitive',
  capability: 'vision',
  speakLabel: 'Looking at the image',
  execute: async ({ path: input }, { toolCallId }) => {
    const cfg = CFG.tools.fs;

    const r = await resolveWithinRoots(input);
    if (!r.ok) return { ok: false, error: r.error };
    const real = r.real;

    const ext = path.extname(real).toLowerCase();
    if (!(ext in IMAGE_MEDIA)) {
      return { ok: false, error: 'Not a supported image type (png, jpg, webp, gif, bmp).' };
    }

    let stat: import('node:fs').Stats;
    try {
      stat = await fsp.stat(real);
    } catch {
      return { ok: false, error: 'That file could not be read.' };
    }
    if (stat.isDirectory()) return { ok: false, error: 'That path is a folder.' };
    if (stat.size > cfg.maxImageBytes) {
      return {
        ok: false,
        error: `That image is too large (${stat.size} bytes; limit ${cfg.maxImageBytes}).`,
      };
    }

    const name = path.basename(real);
    const label = `Image file "${name}":`;

    // Основной путь: даунскейл через nativeImage (png/jpg надёжно декодируются) —
    // общий хелпер vision-стэша (MAX_EDGE/JPEG там же).
    const img = nativeImage.createFromPath(real);
    if (!img.isEmpty()) {
      const { width, height } = stashNativeImage(toolCallId, img, label);
      return { ok: true, note: `Loaded image "${name}".`, width, height };
    }

    // Фолбэк: формат nativeImage не декодит (webp/gif/bmp) — отдаём сырые байты as-is.
    let buf: Buffer;
    try {
      buf = await fsp.readFile(real);
    } catch {
      return { ok: false, error: 'That file could not be read.' };
    }
    stashImage(toolCallId, { data: buf.toString('base64'), mediaType: IMAGE_MEDIA[ext], label });
    return { ok: true, note: `Loaded image "${name}".` };
  },
});
