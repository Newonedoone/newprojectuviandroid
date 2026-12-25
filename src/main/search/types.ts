// ============================================
// SEARCH — типы конфигурации провайдеров веб-поиска (домен `search`)
// ============================================
// Настройки поиска храним отдельно от STT, LLM и TTS. Состав полей зависит
// от kind. Например, SearXNG нужен адрес сервера, Brave — ключ, xAI — ключ
// и модель, которая выполняет поиск.
//
// web_search требует выбранного провайдера. При его отсутствии инструмент
// возвращает подсказку по настройке.
//
// Источник истины — electron-store (ключ `search`, plaintext; ключи API лежат тут,
// а НЕ в бандле renderer). См. src/main/search/index.ts и домен IPC `search:`.

/**
 * Для поиска через Ollama, MiniMax и xAI подходят те же ключи, что и для
 * соответствующих провайдеров в Modules.
 * - `ollama` — Ollama Web Search (hosted): POST ollama.com/api/web_search;
 * - `minimax` — MiniMax Search: POST /v1/coding_plan/search (обычный platform-ключ
 *   работает — проверено пробой; результаты Serper-стиля organic[]);
 * - `xai` — xAI agentic search: POST /v1/responses + server-side тул web_search
 *   (модель задаёт поле model). Получаем текст ответа и ссылки на источники.
 */
export type SearchProviderKind =
  | 'brave'
  | 'tavily'
  | 'firecrawl'
  | 'searxng'
  | 'ollama'
  | 'minimax'
  | 'xai';

// Общие поля любого добавленного провайдера. id проставляет main (не доверяет
// значению из renderer). name — пользовательская подпись карточки.
interface BaseSearchProvider {
  id: string;
  name: string;
}

/** Brave Search API: ключ (передаётся заголовком X-Subscription-Token). */
export interface BraveSearchProvider extends BaseSearchProvider {
  kind: 'brave';
  apiKey: string;
}

/** Tavily: ключ (Authorization: Bearer). */
export interface TavilySearchProvider extends BaseSearchProvider {
  kind: 'tavily';
  apiKey: string;
}

/** Firecrawl: ключ (Authorization: Bearer). */
export interface FirecrawlSearchProvider extends BaseSearchProvider {
  kind: 'firecrawl';
  apiKey: string;
}

/** SearXNG: self-hosted-инстанс, нужен только baseURL; ключ не требуется. */
export interface SearxngSearchProvider extends BaseSearchProvider {
  kind: 'searxng';
  baseURL: string;
}

/** Ollama Web Search (hosted ollama.com): Bearer-ключ — тот же, что у ollama-cloud LLM. */
export interface OllamaSearchProvider extends BaseSearchProvider {
  kind: 'ollama';
  apiKey: string;
}

/** MiniMax Search (coding_plan/search): обычный platform-ключ (тот же, что LLM-kind). */
export interface MinimaxSearchProvider extends BaseSearchProvider {
  kind: 'minimax';
  apiKey: string;
}

/**
 * xAI agentic search: ключ console.x.ai (тот же, что kind xai в Modules) + модель,
 * которая ведёт поисковый цикл.
 */
export interface XaiSearchProvider extends BaseSearchProvider {
  kind: 'xai';
  apiKey: string;
  model: string;
}

export type SearchProviderConfig =
  | BraveSearchProvider
  | TavilySearchProvider
  | FirecrawlSearchProvider
  | SearxngSearchProvider
  | OllamaSearchProvider
  | MinimaxSearchProvider
  | XaiSearchProvider;

/** Состояние раздела Web Search: список добавленных провайдеров + id выбранного (null → поиск неактивен). */
export interface SearchSettings {
  providers: SearchProviderConfig[];
  selectedId: string | null;
  /**
   * Тумблер раздела (калька modules): false — веб-поиск выключен
   * пользователем (свитчер на карточке ModulesPage). Отсутствие записи = включён.
   * Выключено ⇒ getActiveSearchProvider() → null (web_search сообщает модели).
   */
  enabled?: boolean;
}

const SEARCH_PROVIDER_KINDS: readonly SearchProviderKind[] = [
  'brave',
  'tavily',
  'firecrawl',
  'searxng',
  'ollama',
  'minimax',
  'xai',
];

export function isSearchProviderKind(value: unknown): value is SearchProviderKind {
  return typeof value === 'string' && (SEARCH_PROVIDER_KINDS as readonly string[]).includes(value);
}
