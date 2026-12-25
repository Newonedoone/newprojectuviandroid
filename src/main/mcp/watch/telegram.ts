// ============================================
// WATCH-ПРОФИЛЬ: TELEGRAM — `telegram-mcp-bot` (hatip5656)
// ============================================
// Сервер получает обновления через Telegram Bot API и буферизует их в памяти.
// Каждый вызов get_updates читает локальный буфер. Формат для версии 1.1.0.
//   get_updates {chat_id?, limit 1..100 (дефолт 20), since_cursor?} →
//     content[0].text = JSON {messages, cursor, minCursor, count};
//   send_message {chat_id?: number|string, text, parse_mode?, reply_to_message_id?}.
// Попутные факты из кода сервера: `/setup` он перехватывает сам (в стор не попадает — до вотчера
// не дойдёт, зато даёт владельцу chat ID). Отправленные реплики сохраняются с
// direction:'outgoing' (анти-loop — isSelf ниже); text заполняет сам: text ?? caption ??
// "[<media-type>]" — деградация медиа в текст-заглушку работает из коробки.
// ⚠️ Курсор — внутренний счётчик стора (`++currentCursor`), НЕ Telegram update_id: рестарт сервера
// сбрасывает нумерацию. Обработчик учитывает сброс курсора.
// ⚠️ Тулов send_chat_action/get_file/get_me у сервера НЕТ — typing и скачивание медиа
// идут напрямую Bot API из main (токен в env коннектора); форки серверов не делаем.

import { net } from 'electron';
import type { InboundMessage, WatchCursor, WatchProfile, WatchSelf } from '../config';
import { declareUtf8ForText, downloadMediaBytes, formatMediaSize } from './media';

// Для статуса набора и метаданных бота обращаемся к Telegram Bot API напрямую.
// Токен берём из ctx.env. Эти методы не конфликтуют с single-consumer
// ограничением getUpdates (его держит сервер).
async function botApi(
  token: string,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const res = await net.fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(10_000),
  });
  return (await res.json()) as unknown;
}

// FormData-ветка Bot API: отправка файлов — multipart (JSON умеет только ссылки/file id).
// Таймаут щедрее JSON-ветки: аплоад десятков МБ на небыстром канале.
async function botApiForm(token: string, method: string, form: FormData): Promise<unknown> {
  const res = await net.fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  return (await res.json()) as unknown;
}

/** Лимит аплоада файлов ботами Telegram — 50 МБ; фото (sendPhoto) — 10 МБ. */
const TG_SEND_CAP = 50 * 1024 * 1024;
const TG_PHOTO_CAP = 10 * 1024 * 1024;

// Сообщение стора hatip (dist/telegram/store.js + bot.js). Все поля опциональны — защищаемся от
// частичных записей, а не доверяем слепо форме.
interface HatipMessage {
  messageId?: number;
  chatId?: number;
  from?: { id?: number; firstName?: string; username?: string; isBot?: boolean };
  text?: string;
  media?: {
    type?: string;
    fileId?: string;
    fileName?: string;
    mimeType?: string;
    fileSize?: number;
  };
  date?: number;
  direction?: 'incoming' | 'outgoing';
  cursor?: number;
}

interface HatipUpdates {
  messages?: HatipMessage[];
  cursor?: number;
  minCursor?: number;
  count?: number;
}

// Достать текст из CallToolResult ({content:[{type:'text',text}]}). Локальная копия (а не импорт
// mcpResultText из agent/tools/mcp) — модуль самодостаточен для юнит-прогона parse на захваченном
// ответе и не тянет цепочку импортов MCP-клиента.
function resultText(raw: unknown): string {
  const content = (raw as { content?: Array<{ type?: string; text?: string }> })?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('\n');
}

// Строка вложения: вид/имя/mime/размер + file id — без неё модель видела голую заглушку
// "[document]" и не знала даже имени файла. file id — реф для save_attachment: профильный
// fetchMedia превратит его в байты через Bot API getFile.
function attachmentLine(media: HatipMessage['media']): string {
  if (!media?.type) return '';
  const details = [
    media.fileName ? `"${media.fileName}"` : null,
    media.mimeType ?? null,
    typeof media.fileSize === 'number' ? formatMediaSize(media.fileSize) : null,
  ]
    .filter(Boolean)
    .join(', ');
  return `\n[Attachment: ${media.type}${details ? ` (${details})` : ''} | file id: ${media.fileId ?? '?'}]`;
}

// В контекст модели включаем метаданные источника. Для истории обработчик
// сообщений отдельно формирует текст с именем отправителя в квадратных скобках.
function wrapForContext(m: HatipMessage, text: string): string {
  const who =
    [m.from?.firstName, m.from?.username ? `@${m.from.username}` : null]
      .filter(Boolean)
      .join(' ') || 'unknown';
  // message id — в обёртку (симметрично Discord): для легитимного
  // reply_to_message_id в send_message без гаданий модели.
  const meta =
    `from: ${who} (user id: ${m.from?.id ?? '?'}) | chat id: ${m.chatId ?? '?'}` +
    ` | message id: ${m.messageId ?? '?'}`;
  return `[Telegram message | ${meta}]${attachmentLine(m.media)}\n${text}`;
}

function toInbound(m: HatipMessage): InboundMessage {
  const chatId = String(m.chatId ?? '');
  const text = m.text ?? '';
  return {
    // id для dedup: messageId в Telegram уникален внутри чата — соединяем с chatId.
    id: `${chatId}:${m.messageId ?? ''}`,
    text,
    raw: wrapForContext(m, text),
    chatId,
    senderId: m.from?.id !== undefined ? String(m.from.id) : undefined,
    senderName: m.from?.firstName || m.from?.username || undefined,
    // Свои реплики бота сервер кладёт в стор с direction:'outgoing' (анти-loop).
    isSelf: m.direction === 'outgoing',
    isBot: m.from?.isBot === true,
    // Личка: в Telegram id приватного чата == id собеседника (группы — отрицательные id).
    isDM: m.chatId !== undefined && m.chatId === m.from?.id,
    // hatip date — unix секунды; ts-гейт бэклога ждёт миллисекунды.
    ts: typeof m.date === 'number' ? m.date * 1000 : undefined,
    // isMention считает движок через profile.isMention + resolveSelf (лениво).
    media: m.media?.type
      ? {
          kind: m.media.type,
          fileId: m.media.fileId,
          mimeType: m.media.mimeType,
          fileName: m.media.fileName,
          size: m.media.fileSize,
        }
      : undefined,
  };
}

/**
 * Разобрать ответ get_updates → сообщения + курсор. Экспортирован отдельно от профиля — юнит-
 * прогоняем на захваченном ответе сервера без живого подключения. Не-JSON ⇒ бросает (петля вотчера
 * уйдёт в backoff, курсор не сдвинется).
 */
export function parseTelegramUpdates(raw: unknown): {
  messages: InboundMessage[];
  cursor: WatchCursor;
} {
  const data = JSON.parse(resultText(raw)) as HatipUpdates;
  return {
    messages: (data.messages ?? []).map(toInbound),
    cursor: typeof data.cursor === 'number' ? data.cursor : 0,
  };
}

/** Watch-профиль Telegram для каталога пресетов (движок — mcp/watcher.ts). */
export const telegramWatch: WatchProfile = {
  channel: 'Telegram',
  // Команда /setup для получения ID доступна только в Telegram.
  ui: {
    ownerHint: 'Telegram: send /setup to your bot to see it.',
    chatPlaceholder: 'Chat ID (e.g. -1001234567890)',
  },
  readTool: 'get_updates',
  // limit=100 (макс сервера). ⚠️ Переполнение: getRecentUpdates отдаёт ХВОСТ (slice(-limit)),
  // cursor ответа — глобальный счётчик ⇒ >100 новых за тик = старейшие теряются. При poll ~2с
  // это больше 50 сообщений в секунду.
  readArgs: (cursor) =>
    typeof cursor === 'number' ? { since_cursor: cursor, limit: 100 } : { limit: 100 },
  parse: parseTelegramUpdates,
  sendTool: 'send_message',
  // chat_id: сервер принимает number|string; числовые Telegram-id влезают в safe integer — шлём
  // числом, нечисловое (@username) — строкой как есть.
  sendArgs: (chatId, text) => {
    const n = Number(chatId);
    return { chat_id: chatId.trim() !== '' && Number.isSafeInteger(n) ? n : chatId, text };
  },
  // Пропускаем сообщения, накопившиеся до запуска. Если Telegram доставит их
  // после первого опроса, runWatchLoop проверит время отправки по полю ts.
  catchUp: 'skip',
  // «Печатает…»: у hatip тула нет — прямой Bot API sendChatAction (fire-and-forget,
  // ошибки глотаем: индикатор — не повод ронять ход). Действие живёт ~5с, heartbeat движка ~4с.
  signalTyping: async (ctx, chatId) => {
    const token = ctx.env.TELEGRAM_BOT_TOKEN;
    if (!token) return;
    const n = Number(chatId);
    await botApi(token, 'sendChatAction', {
      chat_id: chatId.trim() !== '' && Number.isSafeInteger(n) ? n : chatId,
      action: 'typing',
    }).catch(() => undefined);
  },
  // Скачивание медиа: у hatip тула getFile нет — прямой Bot API getFile (file_id →
  // file_path) + download-URL. Лимит скачивания ботом 20 МБ — держат кап хелпера и сам Bot API
  // (getFile на больший файл вернёт ok:false → null → фолбэк движка). mime приоритетно из
  // метаданных Telegram (голосовые — audio/ogg OPUS); имя файла — из file_path (напр.
  // voice/file_0.oga), по расширению STT определит формат, даже если mime не пришёл.
  fetchMedia: async (ctx, media, signal) => {
    const token = ctx.env.TELEGRAM_BOT_TOKEN;
    if (!token || !media.fileId) return null;
    const data = (await botApi(token, 'getFile', { file_id: media.fileId })) as {
      ok?: boolean;
      result?: { file_path?: string };
    };
    const path = data?.ok ? data.result?.file_path : undefined;
    if (!path) return null;
    const { bytes, mimeType } = await downloadMediaBytes(
      `https://api.telegram.org/file/bot${token}/${path}`,
      signal,
    );
    return {
      bytes,
      mimeType: media.mimeType ?? mimeType,
      fileName: media.fileName ?? path.split('/').pop(),
    };
  },
  // Отправка файлов: у hatip тула отправки документов НЕТ (только send_photo с локальным
  // путём) — прямой Bot API multipart (botApiForm). image/* в пределах фото-лимита шлём
  // sendPhoto (превьюшка в чате); капризы sendPhoto (размерности/ratio/битый файл) — фолбэк в
  // sendDocument (уйдёт файлом — честно); остальное — sendDocument. Кап 50 МБ (лимит ботов).
  sendFile: async (ctx, chatId, file) => {
    const token = ctx.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new Error('Telegram bot token is not configured');
    if (file.bytes.byteLength > TG_SEND_CAP) {
      throw new Error(
        `the file is too large for Telegram bots (${(file.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB, limit 50 MB)`,
      );
    }
    const send = async (
      method: 'sendPhoto' | 'sendDocument',
      field: 'photo' | 'document',
    ): Promise<{ ok?: boolean; description?: string }> => {
      const form = new FormData();
      form.append('chat_id', chatId); // multipart принимает chat_id строкой
      // Каст: BlobPart требует Uint8Array<ArrayBuffer>, а у нас generic ArrayBufferLike —
      // байты приходят из fsp.readFile (обычный, не Shared буфер), сужение безопасно.
      // text/* — с явным charset=utf-8 (симметрично Discord; Telegram превью не строит,
      // но корректный Content-Type лишним не бывает).
      form.append(
        field,
        new Blob([file.bytes as Uint8Array<ArrayBuffer>], {
          type: declareUtf8ForText(file.mimeType) ?? 'application/octet-stream',
        }),
        file.fileName,
      );
      return (await botApiForm(token, method, form)) as { ok?: boolean; description?: string };
    };
    const asPhoto =
      (file.mimeType ?? '').startsWith('image/') && file.bytes.byteLength <= TG_PHOTO_CAP;
    let res = await send(asPhoto ? 'sendPhoto' : 'sendDocument', asPhoto ? 'photo' : 'document');
    if (!res?.ok && asPhoto) res = await send('sendDocument', 'document');
    if (!res?.ok) throw new Error(res?.description || 'Telegram send failed');
  },
  // Идентичность бота (mention-детекция в доверенных чатах): прямой Bot API getMe.
  resolveSelf: async (ctx) => {
    const token = ctx.env.TELEGRAM_BOT_TOKEN;
    if (!token) return null;
    const data = (await botApi(token, 'getMe', {})) as {
      ok?: boolean;
      result?: { id?: number; username?: string };
    };
    if (!data?.ok || !data.result) return null;
    return {
      userId: data.result.id !== undefined ? String(data.result.id) : undefined,
      username: data.result.username,
    };
  },
  // Упоминание в Telegram = вхождение @botusername в текст (регистронезависимо).
  isMention: (m, self: WatchSelf) =>
    !!self.username && m.text.toLowerCase().includes(`@${self.username.toLowerCase()}`),
};
