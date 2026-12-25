// Общие адреса сайта и документации для main.

/**
 * Сайт продукта (лендинг). Используется: кнопка сайта в диалоге About на Linux
 * (`about.ts`), метаданные OAuth-клиента коннекторов (`mcp/oauth.ts`), User-Agent Discord
 * (`mcp/watch/discord.ts`) и атрибуция OpenRouter (`ai/provider.ts`).
 * ⚠️ В OpenRouter этот адрес — публичный идентификатор приложения: при смене
 * статистика в их рейтинге начнётся заново.
 */
export const SITE_URL = 'https://uviapp.ai';

/** Адрес сайта документации без языкового префикса. */
export const DOCS_URL = 'https://docs.uviapp.ai';

/**
 * UI «Help → Documentation» открывает документацию на языке интерфейса.
 * На сайте коды локалей строчные. Пока пользователь не выбрал язык,
 * корневая страница сама подберёт локаль и сохранит метку utm_source.
 */
export function docsFromAppUrl(uiLanguage: string | undefined): string {
  const path = uiLanguage ? `/${uiLanguage.toLowerCase()}` : '/';
  return `${DOCS_URL}${path}?utm_source=app`;
}
