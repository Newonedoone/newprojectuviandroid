// ============================================
// NATIVE TOOL — save_attachment (сохранить вложение мессенджера)
// ============================================
// Тонкая обёртка над профильным fetchMedia вотчера: реф вложения per-платформенный
// (Telegram — file id → прямой Bot API getFile; Discord — готовая CDN-ссылка), модель берёт
// его и connector id из raw-обёртки watcher-хода (строки `[Attachment: …]` и
// `[Source connector id: …]`). Запись — общий слой file-save.ts: дефолт — системная
// Downloads, белый список, числовые суффиксы. Кап — мессенджерские 20 МБ (держит
// downloadMediaBytes внутри fetchMedia профилей + сам Bot API).
//
// Живой коннектор обязателен (getWatchRuntime): выключен/без watch-профиля → внятная
// ошибка модели. Тул generic — платформенное различие свёрнуто в эвристику рефа
// (URL → Discord-ветка, иначе Telegram file id) и в сами хуки профилей.
//
// Ветка API-источника: connector id `api` зарезервирован за API-сервером —
// у его вложений байты пришли с HTTP-запросом и лежат в in-memory стэше (api-server/stash),
// пере-скачивать неоткуда; резолвим по ref напрямую, хвост сохранения общий.

import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../registry';
import { getWatchRuntime } from '../../../mcp/watcher';
import { getApiAttachment } from '../../../api-server/stash';
import type { InboundMedia } from '../../../mcp/config';
import {
  extFromMime,
  nameFromUrl,
  resolveSaveDestination,
  sanitizeFileName,
  saveBytesUnique,
} from './file-save';

/** Свой таймаут: getFile + скачивание 20 МБ на небыстром канале дольше дефолтных 45с не ждём зря. */
const SAVE_TIMEOUT_MS = 60_000;

export const saveAttachmentTool = defineTool({
  name: 'save_attachment',
  description:
    'Save an attachment from a messenger message (Telegram/Discord) or an API request to the user\'s disk. Only use this when the user explicitly asks to save a file (or saving is clearly required by what they asked for) — never save automatically just because a message contains an attachment. Take the connector id and the attachment reference from the message metadata in the conversation: for Telegram pass the file id, for Discord the attachment URL, for the API server pass connector id "api" and the ref from the metadata (API refs expire after about an hour). Note: Discord attachment URLs expire after about a day — for an old message, fetch the message again by its id to get a fresh URL. Default destination is the user\'s Downloads folder; any destination must be inside an allowed folder. Limit 20 MB. Existing files are never overwritten — a numeric suffix is added.',
  inputSchema: z.object({
    connector: z
      .string()
      .min(1)
      .describe('Connector id from the message metadata ("Source connector id").'),
    file_ref: z
      .string()
      .min(1)
      .describe(
        'Attachment reference from the message metadata: Telegram file id, Discord attachment URL, or API attachment ref.',
      ),
    save_as: z
      .string()
      .optional()
      .describe(
        "Optional: a file name (saved into the user's Downloads folder) or an absolute path inside an allowed folder (may start with ~/). Prefer the original file name from the message metadata. Default: the platform's own file name.",
      ),
  }),
  risk: 'sensitive',
  speakLabel: 'Saving the attachment',
  timeoutMs: SAVE_TIMEOUT_MS,
  execute: async ({ connector, file_ref, save_as }, { signal }) => {
    const connectorId = connector.trim();
    const ref = file_ref.trim();
    const isUrl = /^https?:\/\//i.test(ref);

    let fetched: { bytes: Uint8Array; fileName?: string; mimeType?: string };
    if (connectorId === 'api') {
      // Ветка API-источника: байты уже в стэше api-server, скачивать нечего.
      const att = getApiAttachment(ref);
      if (!att) {
        // Самокоррекция: модель на живой проверке галлюцинировала URL —
        // подсказываем, откуда берётся настоящий реф.
        return {
          ok: false,
          error:
            'Attachment not found or expired (API attachment refs live for about an hour). ' +
            'Pass the exact ref value from the "[Attachment: … | ref: …]" line in the message ' +
            'metadata — not a URL or file name. If there is no such line, ask the caller to ' +
            'resend the file.',
        };
      }
      fetched = att;
    } else {
      const rt = getWatchRuntime(connectorId);
      if (!rt) {
        return {
          ok: false,
          error: `No active messenger connector "${connectorId}" — it may be disconnected or not a messenger. Check the Connectors page.`,
        };
      }
      if (!rt.profile.fetchMedia) {
        return { ok: false, error: 'This connector cannot download attachments.' };
      }

      // Реф — платформенный: URL → Discord (CDN-ссылка как есть), иначе Telegram file id.
      const media: InboundMedia = isUrl
        ? { kind: 'document', url: ref }
        : { kind: 'document', fileId: ref };

      let dl;
      try {
        dl = await rt.profile.fetchMedia(rt.ctx, media, signal);
      } catch (e) {
        return {
          ok: false,
          error: `Could not download the attachment: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
      if (!dl) {
        return {
          ok: false,
          error:
            'Could not download the attachment — the reference may be invalid, or the file is too large for the platform (20 MB limit).',
        };
      }
      fetched = dl;
    }

    const mime = fetched.mimeType?.split(';')[0].trim().toLowerCase() || undefined;

    // Имя по умолчанию: метаданные платформы (tg — хвост file_path, dc — filename) →
    // хвост URL-рефа → заглушка; расширение из mime, если своего не вышло.
    let urlName: string | undefined;
    if (isUrl) {
      try {
        urlName = nameFromUrl(new URL(ref));
      } catch {
        // битый URL уже отсёк бы fetchMedia — сюда не попадём, но перестрахуемся
      }
    }
    let fallback = sanitizeFileName(fetched.fileName ?? urlName ?? '') || 'attachment';
    if (!path.extname(fallback)) fallback += extFromMime(mime);

    const dest = resolveSaveDestination(save_as, fallback);
    if (!dest.ok) return { ok: false, error: dest.error };
    const saved = await saveBytesUnique(dest.dir, dest.desired, fetched.bytes, signal);
    if (!saved.ok) return saved;
    return {
      ok: true,
      path: saved.path,
      bytes: fetched.bytes.byteLength,
      ...(mime ? { mimeType: mime } : {}),
    };
  },
});
