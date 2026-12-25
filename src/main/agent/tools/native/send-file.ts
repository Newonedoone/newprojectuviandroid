// ============================================
// NATIVE TOOL — send_file (передача файла в мессенджер или в ответе API)
// ============================================
// Перед чтением проверяем путь через resolveWithinRoots. Для Telegram и Discord
// используем sendFile из профиля мессенджера. Оба профиля отправляют multipart
// напрямую через API платформы и проверяют свой лимит размера (50 и 10 МБ).
//
// Отправка данных наружу имеет риск dangerous. Инструмент не проверяет
// личность отправителя. Учитываем политику подтверждений и метку источника.
// Постоянное разрешение снимает запрос даже для входящих из доверенных чатов.
//
// Для запросов через API идентификатор коннектора `api`
// зарезервирован за API-сервером — файл уходит POST'ом {type:'file'} на webhook ТЕКУЩЕГО
// API-хода либо (sync-ход без webhook) копится в контексте и уезжает инлайн с HTTP-ответом
// (api-server/webhook); chat_id ветке не нужен, вне API-хода/fire-and-forget — внятная ошибка.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { defineTool } from '../registry';
import { getWatchRuntime } from '../../../mcp/watcher';
import { sendFileToApiCaller } from '../../../api-server/webhook';
import { resolveWithinRoots } from '../../fs-access';
import { mimeFromExt } from './file-save';

/** Свой таймаут: аплоад десятков МБ на небыстром канале (дефолтных 45с может не хватить). */
const SEND_TIMEOUT_MS = 120_000;

export const sendFileTool = defineTool({
  name: 'send_file',
  description:
    'Send a file from the user\'s disk to a messenger chat (Telegram/Discord) or back to an API caller as an attachment. Use when asked to send a file, photo or screenshot — reply text is delivered automatically, but files are not: this tool is the only way to attach one. connector: the messenger connector id (from the message metadata or the Connectors page), or "api" to deliver to the API caller — that only works while handling an API request that has a webhook or is waiting for the reply. chat_id: the destination chat/channel id — for the current chat take it from the message metadata; omit it for "api". The file must be inside an allowed folder. Size limits: Telegram 50 MB, Discord 10 MB, API 20 MB. Images are sent with a preview where the platform supports it.',
  inputSchema: z.object({
    connector: z
      .string()
      .min(1)
      .describe('Connector id ("Source connector id" in message metadata), or "api".'),
    chat_id: z
      .string()
      .optional()
      .describe(
        'Destination chat/channel id (from the message metadata, or given by the user). Required for messengers; omit for "api".',
      ),
    path: z
      .string()
      .min(1)
      .describe(
        'Absolute path of the file to send (must be inside an allowed folder; may start with ~/).',
      ),
  }),
  risk: 'dangerous',
  speakLabel: 'Sending a file',
  timeoutMs: SEND_TIMEOUT_MS,
  voiceNote: true, // внешнее/медленное действие — проговаривание
  execute: async ({ connector, chat_id, path: input }, { signal }) => {
    const connectorId = connector.trim();
    const isApi = connectorId === 'api';
    const chat = chat_id?.trim() ?? '';

    // Мессенджер: живой рантайм и chat_id проверяем ДО чтения файла (внятная ошибка раньше);
    // Для API канал доставки задаёт текущий запрос.
    const rt = isApi ? null : getWatchRuntime(connectorId);
    if (!isApi) {
      if (!rt) {
        return {
          ok: false,
          error: `No active messenger connector "${connectorId}" — it may be disconnected or not a messenger. Check the Connectors page.`,
        };
      }
      if (!rt.profile.sendFile) {
        return { ok: false, error: 'This connector cannot send files.' };
      }
      if (!chat) {
        return { ok: false, error: 'chat_id is required for messenger connectors.' };
      }
    }

    const r = await resolveWithinRoots(input);
    if (!r.ok) return { ok: false, error: r.error };

    let bytes: Buffer;
    try {
      const st = await fsp.stat(r.real);
      if (!st.isFile()) return { ok: false, error: 'That path is a folder, not a file.' };
      bytes = await fsp.readFile(r.real, { signal });
    } catch {
      return { ok: false, error: 'Could not read the file.' };
    }

    const fileName = path.basename(r.real);

    // Ветка API: доставка вызвавшему — POST на webhook текущего API-хода
    // либо инлайн с sync-ответом (вне API-хода / fire-and-forget — ошибка из sendFileToApiCaller).
    if (isApi) {
      const sent = await sendFileToApiCaller({ bytes, fileName, mimeType: mimeFromExt(fileName) });
      if (!sent.ok) return sent;
      return { ok: true, sent: fileName, to: 'api caller', bytes: bytes.byteLength };
    }

    // Повторная проверка — сужение типов (фактически недостижимо: проверено выше).
    if (!rt?.profile.sendFile) {
      return { ok: false, error: 'This connector cannot send files.' };
    }
    try {
      await rt.profile.sendFile(rt.ctx, chat, {
        bytes,
        fileName,
        mimeType: mimeFromExt(fileName),
      });
    } catch (e) {
      return {
        ok: false,
        error: `Could not send the file: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    return { ok: true, sent: fileName, to: chat, bytes: bytes.byteLength };
  },
});
