// ============================================
// WATCH-ПРОФИЛЬ: DISCORD — `@sunwood-ai-labs/discord-mcp` (sunwood)
// ============================================
// Сервер поддерживает соединение с Discord Gateway через @discordjs/ws.
// В памяти хранится до 1000 событий, при переполнении теряются самые старые.
// Чтение удаляет события из очереди, поэтому у сервера нет курсора.
// Форматы сообщений для версии 0.2.3.
//   discord_gateway_subscribe {event_types?, guild_ids?, channel_ids?} — REPLACE-фильтры серверной
//     очереди (без подписки копятся ВСЕ события — READY/GUILD_CREATE шумят) → hook prepare;
//   discord_gateway_get_events {max 1..200 (дефолт 50)} → content[0].text = JSON-массив событий
//     {t, d, s, op, shard}; для t='MESSAGE_CREATE' d = полный объект сообщения Discord API;
//   discord_post_message {channel_id, content} — send-тул (confirm:false в каталоге маршрутов —
//     шлёт сразу, без preview-гейта); discord_trigger_typing {channel_id}; идентичность бота —
//     discord_get_current_user {} (GET /users/@me → APIUser JSON).
// Попутные факты из кода сервера: ALLOWED_MENTIONS дефолт 'none' — ответы никого не пингуют;
// discord_gateway_info — ЗАГЛУШКА (константа {connected:true}) — health-check по нему невозможен.
// ⚠️ Drain ⇒ at-most-once: краш между чтением и ходом = сообщение потеряно (принято для
// чат-компаньона). Идемпотентность через рестарты держат persisted seenIds движка.
// ⚠️ GATEWAY_INTENTS (env, ЧИСЛО-битфилд): дефолт сервера 513 (Guilds|GuildMessages) НЕ включает
// ни DirectMessages (4096 — личка владельца!), ни MessageContent (32768 — текст в группах);
// пресет задаёт 37377. Если не включить Message Content в Developer Portal,
// Gateway закроет соединение с кодом 4014. Бот перестанет получать и личные
// сообщения, хотя discord_gateway_info по-прежнему вернёт connected:true.

import type { InboundMessage, WatchCursor, WatchProfile, WatchSelf } from '../config';
import { declareUtf8ForText, downloadMediaBytes, formatMediaSize } from './media';
import { SITE_URL } from '../../links';

/**
 * В версии 0.2.3 сервер повторно регистрирует discord_webhook_create/list/delete
 * при генерации маршрутов и завершается с ошибкой «already registered».
 * Через spawnFiles кладём модуль рядом с пакетом и загружаем его через --import
 * до запуска сервера. Сохраняем первую реализацию с проверками доступа,
 * повторную регистрацию пропускаем. Относительный путь отсчитывается от cwd
 * процесса, SDK загружается из node_modules установленного пакета.
 */
export const DISCORD_STARTUP_SHIM_NAME = 'fix-duplicate-tools.mjs';
export const DISCORD_STARTUP_SHIM = `// UVI: обход краша @sunwood-ai-labs/discord-mcp@0.2.3 «Tool ... is already registered» —
// дубль имён между custom-тулами и генерёнными маршрутами внутри самого сервера. Патчим
// прототип ДО импорта сервера (--import): дубль молча пропускается, первая регистрация
// (custom-реализация с policy-гейтами) выигрывает. Файл генерирует UVI при каждом запуске.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const originalTool = McpServer.prototype.tool;
McpServer.prototype.tool = function patchedTool(...args) {
  try {
    return originalTool.apply(this, args);
  } catch (e) {
    if (String(e?.message).includes('already registered')) return undefined;
    throw e;
  }
};
`;

// --- подмножество форм Discord API (сырой gateway-payload MESSAGE_CREATE) ---
// Все поля опциональны — защищаемся от частичных записей, а не доверяем слепо форме.

interface DiscordUser {
  id?: string;
  username?: string;
  global_name?: string | null;
  bot?: boolean;
}

interface DiscordAttachment {
  url?: string;
  content_type?: string;
  filename?: string;
  size?: number;
}

interface DiscordMessagePayload {
  id?: string;
  channel_id?: string;
  /** У личек (DM) поля НЕТ — это и есть признак isDM. */
  guild_id?: string;
  author?: DiscordUser;
  member?: { nick?: string | null };
  content?: string;
  /** ISO8601 (в отличие от unix-секунд Telegram). */
  timestamp?: string;
  /** Явные упоминания + реплай-пинги («ответ на сообщение бота» тоже попадает сюда). */
  mentions?: DiscordUser[];
  attachments?: DiscordAttachment[];
  sticker_items?: unknown[];
}

interface GatewayEvent {
  t?: string;
  d?: unknown;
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

// Вид медиа по attachment'у (готовые CDN-ссылки — скачивает fetchMedia). Голосовые
// сообщения Discord — тоже attachment (audio/ogg, filename voice-message.ogg); отдельный флаг
// IS_VOICE_MESSAGE не разбираем — любой audio/* маппим в 'voice' (музыкальный файл другу тоже
// «послушает» через STT — осознанное огрубление, у Discord нет деления voice/audio Telegram'а).
function attachmentKind(a: DiscordAttachment): string {
  const mime = a.content_type ?? '';
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'voice';
  return 'document';
}

// Заменить сырые упоминания `<@id>`/`<@!id>` на читаемые @username (по mentions[] payload'а) —
// LLM и History видят имена, а не snowflake-разметку. Неизвестные id остаются как есть.
function cleanContent(text: string, mentions: DiscordUser[] | undefined): string {
  let out = text;
  for (const u of mentions ?? []) {
    if (!u.id) continue;
    const name = `@${u.global_name ?? u.username ?? u.id}`;
    out = out.replaceAll(`<@${u.id}>`, name).replaceAll(`<@!${u.id}>`, name);
  }
  return out;
}

// Передаём модели данные файла и подписанный URL для save_attachment.
// Если срок ссылки истёк, свежую можно получить через discord_fetch_messages
// по ID сообщения из той же обёртки.
function attachmentLine(a: DiscordAttachment | undefined): string {
  if (!a) return '';
  const details = [
    a.filename ? `"${a.filename}"` : null,
    a.content_type ?? null,
    typeof a.size === 'number' ? formatMediaSize(a.size) : null,
  ]
    .filter(Boolean)
    .join(', ');
  return `\n[Attachment: ${attachmentKind(a)}${details ? ` (${details})` : ''} | url: ${a.url ?? '?'}]`;
}

// Обёртка для контекста ЮВИ (raw): метаданные источника видны модели (как у Telegram-профиля),
// History получает чистый text.
function wrapForContext(d: DiscordMessagePayload, text: string): string {
  const who = d.member?.nick || d.author?.global_name || d.author?.username || 'unknown';
  const where = d.guild_id ? ` | server id: ${d.guild_id}` : '';
  // message id — в обёртку: без него модель для легитимного реплая/реакции
  // выдумывала id и добирала его лишним fetch_messages (+секунды к ходу).
  const meta =
    `from: ${who} (user id: ${d.author?.id ?? '?'}) | channel id: ${d.channel_id ?? '?'}` +
    `${where} | message id: ${d.id ?? '?'}`;
  return `[Discord message | ${meta}]${attachmentLine(d.attachments?.[0])}\n${text}`;
}

// MESSAGE_CREATE → InboundMessage; null = не сообщение для хода (нет id/канала, пустой текст без
// медиа — системные/embed-only события).
function toInbound(d: DiscordMessagePayload): InboundMessage | null {
  if (!d.id || !d.channel_id) return null;
  const media = d.attachments?.[0];
  const kind = media ? attachmentKind(media) : d.sticker_items?.length ? 'sticker' : undefined;
  const text = cleanContent(d.content ?? '', d.mentions).trim() || (kind ? `[${kind}]` : '');
  if (!text) return null;
  const ts = d.timestamp ? Date.parse(d.timestamp) : NaN;
  return {
    // Snowflake сообщения глобально уникален — годится в dedup как есть.
    id: d.id,
    text,
    raw: wrapForContext(d, text),
    chatId: d.channel_id,
    senderId: d.author?.id,
    senderName: d.member?.nick || d.author?.global_name || d.author?.username || undefined,
    // ID бота требует отдельного запроса. Для защиты от циклов
    // помечаем сообщения всех ботов как isSelf.
    isSelf: d.author?.bot === true,
    isBot: d.author?.bot === true,
    // Личка = отсутствие guild_id в payload.
    isDM: d.guild_id === undefined,
    ts: Number.isFinite(ts) ? ts : undefined,
    // isMention считает движок через profile.isMention + resolveSelf: mentions[] покрывает и
    // явные @упоминания, и реплай-пинги (текст-скан их не ловит).
    mentionIds: (d.mentions ?? []).map((u) => u.id).filter((id): id is string => !!id),
    media: media
      ? {
          kind: kind ?? 'document',
          url: media.url,
          mimeType: media.content_type,
          fileName: media.filename,
          size: media.size,
        }
      : undefined,
  };
}

/**
 * Разобрать ответ discord_gateway_get_events → сообщения. Экспортирован отдельно от профиля —
 * юнит-прогоняем на захваченном ответе сервера без живого подключения. Не-JSON ⇒ бросает (петля
 * вотчера уйдёт в backoff). Курсора у drain-сервера НЕТ — возвращаем константу 0: базлайн-ветка
 * движка срабатывает ровно один раз (первый дрейн уходит в catch-up policy), cursor-reset
 * детекция (server < ours) не срабатывает никогда (0 < 0 = false).
 */
export function parseDiscordEvents(raw: unknown): {
  messages: InboundMessage[];
  cursor: WatchCursor;
} {
  const events = JSON.parse(resultText(raw)) as GatewayEvent[];
  const messages = (Array.isArray(events) ? events : [])
    .filter((ev) => ev?.t === 'MESSAGE_CREATE')
    .map((ev) => toInbound((ev.d ?? {}) as DiscordMessagePayload))
    .filter((m): m is InboundMessage => m !== null);
  return { messages, cursor: 0 };
}

/** Лимит длины сообщения Discord для ботов — 2000 символов (кодпоинтов). */
const DISCORD_CONTENT_LIMIT = 2000;

/** Кап отправки файлов — 10 МБ (дефолт сервера без бустов; аплоад больше Discord отклонит). */
const DC_SEND_CAP = 10 * 1024 * 1024;

// Обрезка ответа под лимит платформы (по кодпоинтам — surrogate-пары не рвём). Полный текст
// остаётся в сессии/History; урезается только доставка в мессенджер (v1-упрощение; нарезку на
// несколько сообщений не делаем — контракт sendTool = один вызов).
function clampContent(text: string): string {
  const chars = [...text];
  if (chars.length <= DISCORD_CONTENT_LIMIT) return text;
  return chars.slice(0, DISCORD_CONTENT_LIMIT - 1).join('') + '…';
}

/** Watch-профиль Discord для каталога пресетов (движок — mcp/watcher.ts). */
export const discordWatch: WatchProfile = {
  channel: 'Discord',
  // В Discord используем термин channel. ID видны в Developer Mode.
  // Для получения текста сообщений нужен привилегированный интент Message Content.
  ui: {
    ownerHint:
      'Discord: enable Developer Mode (Settings → Advanced), then right-click your name → ' +
      'Copy User ID.',
    chatPlaceholder: 'Channel ID (right-click the channel → Copy Channel ID)',
  },
  // Однократная инициализация петли: сузить серверную очередь до MESSAGE_CREATE — без подписки
  // сервер копит ВСЕ события gateway (READY/GUILD_CREATE и пр. шумят в каждом дрейне и могут
  // вытеснить сообщения из капа 1000). Фильтры replace-семантики; движок ретраит до успеха.
  prepare: async (ctx, signal) => {
    await ctx.callTool('discord_gateway_subscribe', { event_types: ['MESSAGE_CREATE'] }, signal);
  },
  readTool: 'discord_gateway_get_events',
  // Дрейн: макс сервера за вызов — 200; курсор не используется (см. parseDiscordEvents).
  readArgs: () => ({ max: 200 }),
  parse: parseDiscordEvents,
  sendTool: 'discord_post_message',
  // post_message работает и в личках: DM — это тоже канал (channel_id из payload), бот может
  // писать в существующий DM-канал. confirm:false в каталоге маршрутов — шлёт без preview-гейта.
  sendArgs: (chatId, text) => ({ channel_id: chatId, content: clampContent(text) }),
  // Догонка бэклога — skip (дефолт движка, здесь явно): drain-сервер стартует вместе с нами,
  // бэклога на старте практически нет; опоздавшие ловит ts-гейт движка.
  catchUp: 'skip',
  // «Печатает…»: у sunwood тул ЕСТЬ (в отличие от hatip) — зовём его; индикатор Discord живёт
  // ~10с, heartbeat движка ~4с. Ошибки глотает движок (fire-and-forget).
  signalTyping: async (ctx, chatId) => {
    await ctx.callTool(
      'discord_trigger_typing',
      { channel_id: chatId },
      AbortSignal.timeout(10_000),
    );
  },
  // Скачивание медиа: attachments[].url — готовая CDN-ссылка (в отличие от Telegram —
  // без промежуточного getFile), качаем общим хелпером (кап 20 МБ). mime приоритетно из
  // payload'а (content_type), имя файла — для определения формата STT по расширению.
  fetchMedia: async (_ctx, media, signal) => {
    if (!media.url) return null;
    const { bytes, mimeType } = await downloadMediaBytes(media.url, signal);
    return { bytes, mimeType: media.mimeType ?? mimeType, fileName: media.fileName };
  },
  // В 0.2.3 отправка через discord_post_message_files может вернуть успех без
  // доставки сообщения. В files.js есть двойной префикс версии. Это
  // единственный тул сервера, постящий на `/v10/channels/…` через REST-клиент с version:'10',
  // итоговый URL дублирует префикс (`/api/v10/v10/…`) → 404 ВСЕГДА; обёртка регистрации
  // (index.js) при этом глотает ошибку в обычный text-результат БЕЗ isError — снаружи «успех».
  // Репо спит, фикс-версии нет; по правилу «без форков» — прямой REST Discord из main с токеном
  // env коннектора (паттерн Telegram botApiForm; симметрично typing/getFile hatip). multipart:
  // payload_json + files[0]; allowed_mentions 'none' — как у ответов вотчера (никого не пингуем).
  sendFile: async (ctx, chatId, file) => {
    const token = ctx.env.DISCORD_BOT_TOKEN;
    if (!token) throw new Error('Discord bot token is not configured');
    if (file.bytes.byteLength > DC_SEND_CAP) {
      throw new Error(
        `the file is too large for Discord (${(file.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB, limit 10 MB without server boosts)`,
      );
    }
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ allowed_mentions: { parse: [] } }));
    // Каст: BlobPart требует Uint8Array<ArrayBuffer> (байты из fsp.readFile — не Shared буфер).
    form.append(
      'files[0]',
      new Blob([file.bytes as Uint8Array<ArrayBuffer>], {
        // text/* — с явным charset=utf-8: CDN отдаёт этот Content-Type как есть, без charset
        // инлайн-превью декодировало кириллицу легаси-дефолтом в абракадабру.
        type: declareUtf8ForText(file.mimeType) ?? 'application/octet-stream',
      }),
      file.fileName,
    );
    // ⚠️ ИМЕННО Node fetch (undici), НЕ net.fetch: Chromium-стек Electron шлёт браузерный
    // фингерпринт (sec-fetch-*/UA/TLS), и edge Discord блокирует Bot-токен «из браузера» —
    // 403 code 40333 «internal network error». Node-стек — тот же
    // транспорт, что у discord.js/rest в самом сервере. User-Agent — требование Discord API.
    const res = await fetch(`https://discord.com/api/v10/channels/${chatId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'User-Agent': `DiscordBot (${SITE_URL}, 1.0)`,
      },
      body: form,
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = ((await res.json()) as { message?: string })?.message ?? '';
      } catch {
        // не-JSON тело — достаточно статуса
      }
      throw new Error(`Discord API error ${res.status}${detail ? `: ${detail}` : ''}`);
    }
  },
  // Идентичность бота (mention-детекция в доверенных чатах): discord_get_current_user =
  // GET /users/@me → APIUser JSON. Кривая форма ⇒ null (движок ретраит раз в 60с).
  resolveSelf: async (ctx) => {
    const raw = await ctx.callTool('discord_get_current_user', {}, AbortSignal.timeout(10_000));
    try {
      const user = JSON.parse(resultText(raw)) as DiscordUser;
      if (!user?.id) return null;
      return { userId: user.id, username: user.username };
    } catch {
      return null;
    }
  },
  // Упоминание — по mentions[] payload'а (mentionIds): ловит и явные @Юви, и реплай-пинги.
  // Текст-скан не нужен — сырые `<@id>` для известных юзеров уже заменены на @username в parse.
  isMention: (m, self: WatchSelf) => !!self.userId && (m.mentionIds ?? []).includes(self.userId),
};
