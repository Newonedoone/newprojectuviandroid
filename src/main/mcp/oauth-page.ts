// ============================================
// Страница OAuth-колбэка — что браузер показывает после редиректа на loopback
// ============================================
// Одна страница на все коннекторы с нашей транспортной OAuth (auth:'oauth' — Notion, Todoist,
// custom http/sse). Пресеты со входом силами самого сервера (Gmail, Google Calendar, Spotify)
// показывают СВОИ страницы — их не трогаем (форков не делаем).
//
// Страница содержит логотип, заголовок и пояснение. Светлая страница
// без адаптации под тему приложения (браузерные страницы у людей обычно светлые — тёмная ударила
// бы контрастом). Два состояния: «вход выполнен» — код пойман (обмен на токены идёт уже после
// ответа, итог показывает приложение), и «не удалось» — с текстом ошибки от провайдера.
//
// Тексты — на языке UI: i18n живёт в renderer, поэтому строки едут вместе с вызовом
// `mcp:oauthLogin`. В main остаётся английский текст по умолчанию.

import logoSvg from '../../renderer/src/assets/images/logo.svg?raw';

/** Тексты страницы (зеркало — `OAuthPageLabels` в src/preload/api/mcp.ts). */
export interface OAuthPageLabels {
  /** Язык UI для `<html lang>` (i18n.language). */
  lang: string;
  /** Заголовок вкладки браузера — имя приложения. */
  appName: string;
  successTitle: string;
  successText: string;
  errorTitle: string;
  errorText: string;
}

/** Исход колбэка: код пойман ИЛИ ошибка (detail — текст провайдера, если он его прислал). */
export type OAuthPageOutcome = { ok: true } | { ok: false; detail?: string };

/** Английский фолбэк — на случай, если renderer строк не прислал (или прислал битые). */
export const DEFAULT_OAUTH_PAGE_LABELS: OAuthPageLabels = {
  lang: 'en',
  appName: 'UVI',
  successTitle: 'Signed in',
  successText: 'You can close this tab and return to UVI.',
  errorTitle: 'Sign-in failed',
  errorText: 'Return to UVI and try again.',
};

// Кап длины строк с границы IPC и текста ошибки провайдера (он приходит из адресной строки).
const MAX_LABEL_LENGTH = 300;
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

/**
 * Валидация строк страницы на границе IPC: каждое поле — непустая строка разумной длины, иначе
 * английский фолбэк этого поля; `lang` — BCP 47-подобный тег.
 */
export function sanitizeOAuthPageLabels(raw: unknown): OAuthPageLabels {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = (key: keyof OAuthPageLabels): string => {
    const v = src[key];
    return typeof v === 'string' && v.trim() && v.length <= MAX_LABEL_LENGTH
      ? v.trim()
      : DEFAULT_OAUTH_PAGE_LABELS[key];
  };
  const lang = typeof src.lang === 'string' && LANG_RE.test(src.lang) ? src.lang : 'en';
  return {
    lang,
    appName: pick('appName'),
    successTitle: pick('successTitle'),
    successText: pick('successText'),
    errorTitle: pick('errorTitle'),
    errorText: pick('errorText'),
  };
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

// Берём тот же логотип, что и в светлой шапке приложения. У локального сервера
// нет каталога статики, поэтому встраиваем SVG в main и отдаём через data URL.
// Элемент <img> изолирует ID фильтров SVG от документа.
const LOGO_URL = `data:image/svg+xml;base64,${Buffer.from(logoSvg).toString('base64')}`;

/**
 * CSP страницы: разрешены только встроенные стили и data-картинки. Страница выводит текст из
 * адресной строки (ошибку провайдера) — он экранируется, а CSP страхует сверху.
 */
export const OAUTH_PAGE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

/** HTML страницы колбэка на языке UI. */
export function renderOAuthPage(labels: OAuthPageLabels, outcome: OAuthPageOutcome): string {
  const title = outcome.ok ? labels.successTitle : labels.errorTitle;
  const text = outcome.ok ? labels.successText : labels.errorText;
  const detail = !outcome.ok && outcome.detail ? outcome.detail.slice(0, MAX_LABEL_LENGTH) : '';
  return (
    '<!doctype html>' +
    `<html lang="${escapeHtml(labels.lang)}">` +
    '<head>' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(labels.appName)}</title>` +
    `<link rel="icon" href="${LOGO_URL}">` +
    '<style>' +
    'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center;color:#1f1f23}' +
    'main{max-width:28rem;margin:18vh auto 0;padding:0 1.5rem}' +
    'img{width:64px;height:64px}' +
    'h1{font-size:1.5rem;font-weight:600;margin:1.25rem 0 .5rem}' +
    'p{margin:.25rem 0;color:#5c5c66;line-height:1.5;overflow-wrap:anywhere}' +
    '.detail{font-size:.875rem;margin-bottom:.75rem}' +
    '</style>' +
    '</head>' +
    '<body><main>' +
    `<img src="${LOGO_URL}" alt="">` +
    `<h1>${escapeHtml(title)}</h1>` +
    (detail ? `<p class="detail">${escapeHtml(detail)}</p>` : '') +
    `<p>${escapeHtml(text)}</p>` +
    '</main></body></html>'
  );
}
