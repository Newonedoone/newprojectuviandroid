// ============================================
// WATCH-ПРОФИЛЬ: TWITCH — `twitch-irc-mcp` (CodingButter)
// ============================================
// Curator-side модуль: статический импорт из каталога пресетов (mcp/config.ts), НЕ рантайм-плагин.
// Сервер — queue-backed pull, как tg/dc: при старте сам подключается к Twitch IRC (tmi.js, WSS),
// складывает входящие в in-memory стор (кап 1000/канал, prune старейших); read-тул читает ИЗ ПАМЯТИ
// сервера — частый поллинг в API Twitch не ходит. Свои сообщения бота сервер отфильтровывает ещё в
// обработчике (`if (self) return`) — анти-эхо by design, isSelf у нас всегда неизвестен/false.
// Формы вычитаны по коду тарбола 1.0.3 (боевой файл — lib/mcpServer.js, его грузит bin/cli.js) и
// подтверждены живой проверкой пользователя:
//   filterMessages {channel?, username?, contains?, since?, until?, page?, pageSize?} →
//     content[0].text = 'Filtered messages:…' + строки `[ISO-ts] #channel username: message`
//     (пусто → 'No messages found matching the filter criteria'; ошибка → isError:true);
//     since — строка, сервер парсит new Date(since), граница ВКЛЮЧАЮЩАЯ (>=), пагинация
//     применяется только при обоих page+pageSize (нам не нужна: без неё отдаёт всё окно);
//   sendMessage {channel, text}.
// ⚠️ Отличия от tg/dc, зафиксированные решения:
//  - read-тул отдаёт ТЕКСТ, не JSON → парсер построчным regex (не-сообщения пропускаем);
//  - настоящий IRC message id в сторе ЕСТЬ (userstate.id), но в вывод тула НЕ попадает →
//    dedup-id синтезируем из ts(мс)+канал+ник+hash(текст); коллизия = тот же юзер, тот же текст,
//    та же миллисекунда — практически исключено (rate-limit Twitch ~1 сообщ/с на юзера);
//  - числового user-id в выводе нет → policy Owner работает ПО НИКУ (lowercase-логин);
//    ник в выводе — display-name (`display-name || username` в сторе сервера): для латиницы
//    lowercase(display-name) == login, а вот ЛОКАЛИЗОВАННЫЙ display-name (CJK) с логином не
//    совпадёт — известное ограничение, для кейса «свой канал владельца» не встречается;
//  - лички в IRC нет → маппинг «СВОЙ канал владельца = личка»: isDM = (chatId === senderId),
//    т.е. автор пишет в канале с именем своего же логина (имя канала Twitch = логин аккаунта).
//    Владелец в своём канале проходит owner-путь политики; чужие каналы — через Trusted chats;
//  - курсор — ISO-timestamp последнего виденного сообщения, ведём САМИ (сервер курсора не отдаёт):
//    parse держит максимум в замыкании (фабрика createTwitchParse), на пустом тике возвращает
//    прежний. Включающая граница since → дубль граничного сообщения на стыке снимается seenIds;
//  - isBot определить нельзя (IRC-теги ботов не помечают) → в trusted-чатах чужой авто-ответчик
//    гейтом «игнор ботов» не отсечётся; страховка — дефолт respondTo:'mention';
//  - typing-индикатора и файлов в чате Twitch нет → signalTyping/fetchMedia/sendFile не заданы.
// Known behaviors сервера: на старте tmi.js дёргает мёртвый kraken за эмоут-сетами (падение молча
// гасится, чату не мешает); протухший/битый токен = «Login authentication failed» и exit 1 (статус
// коннектора покажет ошибку); в dev-терминале Ctrl+C гасит приложение, но child может пережить
// первый SIGINT (крутится реконнект tmi.js) — добить вторым Ctrl+C, в проде менеджер убивает
// child штатно.

import { createHash } from 'node:crypto';
import type { InboundMessage, WatchCursor, WatchProfile, WatchSelf } from '../config';

// Достать текст из CallToolResult ({content:[{type:'text',text}]}). Локальная копия (как у
// tg/dc-профилей) — модуль самодостаточен для юнит-прогона parse на захваченном ответе.
function resultText(raw: unknown): string {
  const content = (raw as { content?: Array<{ type?: string; text?: string }> })?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('\n');
}

// Строка сообщения filterMessages/getAllMessages: `[ISO-ts] #channel username: message`.
// username — non-greedy до ПЕРВОГО ': ' (двоеточия в никах Twitch невозможны; сообщение с ': '
// внутри не рвётся). Например, `[2025-01-01T10:00:00.000Z] #channel user: hello`.
const LINE_RE = /^\[(\S+)\] #(\S+) (.+?): (.*)$/;

/** Лимит длины сообщения чата Twitch — 500 символов (кодпоинтов); сервер сам НЕ режет. */
const TWITCH_CONTENT_LIMIT = 500;

// Обрезка ответа под лимит платформы (по кодпоинтам — surrogate-пары не рвём). Полный текст
// остаётся в сессии/History; урезается только доставка в чат (как clampContent у Discord).
function clampContent(text: string): string {
  const chars = [...text];
  if (chars.length <= TWITCH_CONTENT_LIMIT) return text;
  return chars.slice(0, TWITCH_CONTENT_LIMIT - 1).join('') + '…';
}

// Обёртка для контекста ЮВИ (raw): метаданные источника видны модели (как у tg/dc). message id
// в обёртку не кладём — у sendMessage нет реплаев, модель ничего с ним не сделает.
function wrapForContext(channel: string, username: string, iso: string, text: string): string {
  return `[Twitch chat message | channel: #${channel} | from: ${username} | time: ${iso}]\n${text}`;
}

function toInbound(iso: string, channel: string, username: string, text: string): InboundMessage {
  const ts = Date.parse(iso);
  const chatId = channel.toLowerCase();
  // Ник → lowercase: display-name латиницей отличается от логина только регистром, а policy
  // сравнивает строками (Owner ID вводится строчным логином — см. ui.ownerHint).
  const senderId = username.toLowerCase();
  const hash = createHash('sha1').update(text).digest('hex').slice(0, 8);
  return {
    // Синтетический dedup-id (настоящего id в выводе тула нет): мс-точность ts + автор + текст.
    id: `${chatId}:${Number.isFinite(ts) ? ts : iso}:${senderId}:${hash}`,
    text,
    raw: wrapForContext(chatId, username, iso, text),
    chatId,
    senderId,
    senderName: username,
    // isSelf не ставим: свои сообщения сервер в стор не кладёт вовсе (анти-эхо на его стороне).
    // «Свой канал владельца = личка» — см. шапку модуля.
    isDM: chatId === senderId,
    ts: Number.isFinite(ts) ? ts : undefined,
    // isMention считает движок через profile.isMention + resolveSelf (лениво).
  };
}

/**
 * Фабрика парсера filterMessages. Курсор (ISO-ts последнего виденного сообщения) сервер не отдаёт —
 * ведём его в замыкании: непустой батч сдвигает максимум, пустой возвращает прежний (контракт
 * движка: parse обязан вернуть курсор на каждом тике). Замыкание переживает рестарт петли — это
 * безопасно: устаревший курсор лишь расширяет окно since, дубли снимает seenIds; свежий инстанс
 * стартует с '' (falsy ⇒ readArgs читает весь буфер — base-line и так уходит в catch-up).
 * Экспортирована отдельно — юнит-прогон parse на захваченном ответе без живого подключения.
 */
export function createTwitchParse(): (raw: unknown) => {
  messages: InboundMessage[];
  cursor: WatchCursor;
} {
  let maxTs = 0; // максимум виденных ts (мс); 0 = ещё ничего не видели (курсор '')
  return (raw) => {
    // Ошибку тул отдаёт содержимым с isError (сервер ловит свои исключения) — бросаем, чтобы
    // петля ушла в backoff, а не приняла ошибку за пустой тик.
    if ((raw as { isError?: boolean })?.isError) {
      throw new Error(resultText(raw) || 'Twitch read tool failed');
    }
    const messages: InboundMessage[] = [];
    for (const line of resultText(raw).split('\n')) {
      const m = LINE_RE.exec(line);
      if (!m) continue; // заголовок 'Filtered messages:…' / 'No messages found…' / прочий шум
      const msg = toInbound(m[1], m[2], m[3], m[4]);
      if (msg.ts !== undefined) maxTs = Math.max(maxTs, msg.ts);
      messages.push(msg);
    }
    return { messages, cursor: maxTs > 0 ? new Date(maxTs).toISOString() : '' };
  };
}

/** Watch-профиль Twitch для каталога пресетов (движок — mcp/watcher.ts). */
export const twitchWatch: WatchProfile = {
  channel: 'Twitch',
  ui: {
    ownerHint: 'Twitch: your channel login in lowercase (the name in twitch.tv/<login>).',
    chatPlaceholder: 'Channel login (lowercase, no #)',
    trustedNote:
      'Trusted chats are other Twitch channels; the bot must join them first (TWITCH_CHANNEL ' +
      'env or the joinChannel tool).',
  },
  readTool: 'filterMessages',
  // Канал в readArgs не задаём: без него тул отдаёт сообщения ВСЕХ заджойненных каналов (свой из
  // env + добавленные joinChannel), а маршрутизацию даёт #channel в каждой строке. since —
  // курсор-ISO (включающая граница: дубль на стыке снимет seenIds); falsy-курсор (базлайн/пустой
  // стор) = весь буфер, базлайн уходит в catch-up.
  readArgs: (cursor) => (typeof cursor === 'string' && cursor !== '' ? { since: cursor } : {}),
  parse: createTwitchParse(),
  sendTool: 'sendMessage',
  sendArgs: (chatId, text) => ({ channel: chatId, text: clampContent(text) }),
  // Догонка бэклога — skip (дефолт движка, здесь явно, как у tg/dc): на накопившееся за время
  // выключения не отвечаем. Буфер сервера умирает вместе с ним ⇒ типичный рестарт бэклога и не
  // приносит; ts-гейт движка закрывает остаток.
  catchUp: 'skip',
  // Идентичность бота — из env коннектора (логин аккаунта бота); тулом ходить незачем, а
  // getStatus ник и не отдаёт. resolveSelf кэшируется движком на жизнь петли.
  resolveSelf: async (ctx) => {
    const username = ctx.env.TWITCH_USERNAME?.trim().toLowerCase();
    return username ? ({ username } satisfies WatchSelf) : null;
  },
  // Упоминание в Twitch-чате = вхождение @botname в текст (регистронезависимо) — других
  // механизмов адресации у платформы нет (реплаи IRC-тегами в вывод тула не попадают).
  isMention: (m, self: WatchSelf) =>
    !!self.username && m.text.toLowerCase().includes(`@${self.username.toLowerCase()}`),
};
