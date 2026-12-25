// ============================================
// WATCH MEDIA — общий хелпер скачивания медиа мессенджеров
// ============================================
// Байты медиа достаём в main через net.fetch (Node-сеть, CSP renderer'а не при чём): Telegram —
// download-URL после прямого Bot API getFile (собирает профиль), Discord — готовая CDN-ссылка из
// attachments[]. Кап размера единый: лимит скачивания Bot API для ботов — 20 МБ; Discord режем тем
// же капом (голосовые всегда меньше, а больше и STT-провайдерам не скормить). Ошибки — throw:
// вызывающий (resolveVoicePart в движке) превращает их в вежливый фолбэк, ход не роняется.

import { net } from 'electron';

/** Кап скачивания медиа: лимит Bot API Telegram (20 МБ); больше не едят и STT-провайдеры. */
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

/** Таймаут скачивания по умолчанию (голосовые — сотни КБ, 30с хватает с запасом). */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/**
 * Скачать байты по URL с капом размера: по Content-Length ДО чтения тела и по факту после
 * (заголовка может не быть). mimeType — из Content-Type ответа (без параметров), если сервер отдал.
 */
export async function downloadMediaBytes(
  url: string,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; mimeType?: string }> {
  const res = await net.fetch(url, { signal: signal ?? AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`media download failed (HTTP ${res.status})`);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_MEDIA_BYTES) throw new Error(sizeError(declared));
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_MEDIA_BYTES) throw new Error(sizeError(bytes.byteLength));
  const mime = res.headers.get('content-type')?.split(';')[0].trim();
  return { bytes, mimeType: mime || undefined };
}

function sizeError(size: number): string {
  return `media is too large (${(size / (1024 * 1024)).toFixed(1)} MB, limit 20 MB)`;
}

/**
 * Дополнить ТЕКСТОВЫЙ mime явной кодировкой utf-8: платформа отдаёт вложение с
 * Content-Type части аплоада как есть, а `text/plain` БЕЗ charset вьюеры декодируют
 * легаси-дефолтом (windows-1252) — кириллица UTF-8 превращалась в абракадабру в инлайн-превью
 * Discord. Современный текст — UTF-8/ASCII (надмножество),
 * объявляем смело; не-текстовые mime не трогаем.
 */
export function declareUtf8ForText(mime?: string): string | undefined {
  if (!mime) return undefined;
  return mime.startsWith('text/') && !mime.includes('charset') ? `${mime}; charset=utf-8` : mime;
}

/**
 * Человекочитаемый размер файла для строки вложения в raw-обёртках профилей:
 * модель называет размер пользователю и прикидывает, влезет ли файл в капы скачивания/отправки.
 */
export function formatMediaSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
