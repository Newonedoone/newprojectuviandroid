// ============================================
// AI — резолв активного провайдера (main)
// ============================================
// Сетевые адаптеры в main получают активного провайдера из modules.
// Отсутствие провайдера и выключенный модуль требуют разных действий в UI,
// поэтому requireProvider различает эти ошибки.

import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import { SITE_URL } from '../links';
import { getActiveProvider, getModuleAvailability } from '../modules';
import type { ModuleId, ProviderConfig } from '../modules/types';

/**
 * «Провайдер модуля не настроен» — типизированная ошибка: оркестратор
 * по instanceof отличает её от сетевых/провайдерских ошибок и показывает
 * пользователю модалку «настрой модуль в Modules» вместо сырого текста ошибки.
 * Несёт module — модалка ведёт прямо на страницу нужного модуля.
 */
export class ProviderNotConfiguredError extends Error {
  readonly module: ModuleId;

  constructor(module: ModuleId) {
    super(`No active provider configured for "${module}". Configure it in Modules settings.`);
    this.name = 'ProviderNotConfiguredError';
    this.module = module;
  }
}

/**
 * «Модуль выключен свитчером» — отдельный вид от «не настроен»:
 * провайдер выбран, но пользователь выключил модуль на карточке ModulesPage.
 * Модалка в renderer предлагает включить обратно одной кнопкой (kind 'disabled').
 */
export class ProviderDisabledError extends Error {
  readonly module: ModuleId;

  constructor(module: ModuleId) {
    super(`The "${module}" module is turned off. Turn it on in Modules settings.`);
    this.name = 'ProviderDisabledError';
    this.module = module;
  }
}

/** Активный провайдер модуля или типизированная ошибка (выключен / не настроен). */
export function requireProvider(module: ModuleId): ProviderConfig {
  if (getModuleAvailability(module) === 'disabled') throw new ProviderDisabledError(module);
  const provider = getActiveProvider(module);
  if (!provider) throw new ProviderNotConfiguredError(module);
  return provider;
}

// Имя приложения для атрибуции в OpenRouter (из productName) — отображаемое имя в
// колонке App логов запросов (openrouter.ai → Activity) вместо «Unknown».
export const OPENROUTER_APP_TITLE = 'Uvi';

// OpenRouter использует HTTP-Referer как публичный идентификатор приложения.
// При смене адреса статистика в рейтинге начнётся заново. Значение null
// отключает атрибуцию во всех вызовах openRouterAttribution (LLM, STT и TTS).
const OPENROUTER_APP_URL: string | null = SITE_URL;

/**
 * Заголовки атрибуции приложения для OpenRouter. Возвращает их ТОЛЬКО для kind
 * 'openrouter' (другим провайдерам слать незачем). ВАЖНО: без `HTTP-Referer`
 * OpenRouter не создаёт страницу приложения и не атрибутирует запросы (App =
 * «Unknown») — заголовки имени (`X-OpenRouter-Title` актуальное / `X-Title` legacy)
 * сами по себе бесполезны, работают только В ПАРЕ с `HTTP-Referer`. Поэтому пока
 * `OPENROUTER_APP_URL` не задан — возвращаем пусто (ничего лишнего не шлём).
 */
export function openRouterAttribution(provider: ProviderConfig): Record<string, string> {
  if (provider.kind !== 'openrouter' || !OPENROUTER_APP_URL) return {};
  return {
    'HTTP-Referer': OPENROUTER_APP_URL,
    'X-OpenRouter-Title': OPENROUTER_APP_TITLE,
    'X-Title': OPENROUTER_APP_TITLE,
  };
}

// Запасной ID разговора для OpenCode, когда сессии ещё нет (ход до создания её id,
// служебный вызов вне сессии): стабилен в пределах процесса.
const OPENCODE_FALLBACK_SESSION = randomUUID();

/**
 * Для обоих планов OpenCode передаём ID текущей сессии и User-Agent с именем
 * и версией приложения. Без x-opencode-session план Go возвращал MissingSessionID.
 * Пока сессия ещё не создана, используем один запасной ID на процесс.
 */
export function openCodeRouting(
  provider: ProviderConfig,
  sessionId: string | null | undefined,
): Record<string, string> {
  if (provider.kind !== 'opencode') return {};
  return {
    'x-opencode-session': sessionId || OPENCODE_FALLBACK_SESSION,
    'User-Agent': `${app.getName()}/${app.getVersion()}`,
  };
}

/**
 * Протокол запроса к модели OpenCode: `chat` — /chat/completions,
 * `google` — /models/<id>, `anthropic` — /messages, `responses` — OpenAI /responses.
 */
export type OpenCodeProtocol = 'chat' | 'google' | 'anthropic' | 'responses';

/**
 * Выбираем протокол по префиксу ID, поскольку каталог /models его не сообщает.
 * Для Qwen и MiniMax сохраняем проверенный путь через /chat/completions.
 */
export function openCodeProtocol(model: string): OpenCodeProtocol {
  const id = model.trim().toLowerCase();
  if (id.startsWith('gemini-')) return 'google';
  if (id.startsWith('claude-')) return 'anthropic';
  if (/^(gpt-|grok-|muse-spark-)/.test(id)) return 'responses';
  return 'chat';
}
