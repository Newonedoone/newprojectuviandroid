import { ipcRenderer } from 'electron';

// Конфигурация провайдеров веб-поиска (зеркало src/main/ipc/search.ts, домен
// `search:`). main владеет настройками в electron-store (ключ `search`), renderer
// читает/меняет их только через эти каналы. Типы здесь самодостаточны (renderer не
// импортирует src/main — composite-проекты разведены) и структурно повторяют
// src/main/search/types.ts: при правке формы провайдера держать в синхроне.
//
// Отдельный домен от `modules:` (STT/LLM/TTS) — провайдеры поиска структурно иные.
// Бесплатного дефолта нет: без выбранного провайдера web_search неактивен.

/** Способы подключения провайдера поиска. */
export type SearchProviderKind =
  | 'brave'
  | 'tavily'
  | 'firecrawl'
  | 'searxng'
  | 'ollama'
  | 'minimax'
  | 'xai';

// Общие поля черновика из формы (без id — его проставляет main).
interface SearchProviderDraftBase {
  name: string;
}

/** Черновик провайдера поиска из формы (то, что renderer отдаёт в add/update). */
export type SearchProviderDraft =
  | (SearchProviderDraftBase & { kind: 'brave'; apiKey: string })
  | (SearchProviderDraftBase & { kind: 'tavily'; apiKey: string })
  | (SearchProviderDraftBase & { kind: 'firecrawl'; apiKey: string })
  | (SearchProviderDraftBase & { kind: 'searxng'; baseURL: string })
  // Для поиска подходят ключи соответствующих провайдеров Modules. У xAI дополнительно
  // model (модель, ведущая agentic-поиск через Responses API).
  | (SearchProviderDraftBase & { kind: 'ollama'; apiKey: string })
  | (SearchProviderDraftBase & { kind: 'minimax'; apiKey: string })
  | (SearchProviderDraftBase & { kind: 'xai'; apiKey: string; model: string });

/** Сохранённый провайдер = черновик + присвоенный main id. */
export type SearchProviderConfig = SearchProviderDraft & { id: string };

/** Состояние раздела Web Search: список добавленных провайдеров + id выбранного (или null). */
export interface SearchSettings {
  providers: SearchProviderConfig[];
  selectedId: string | null;
  /** Тумблер раздела: false — выключен свитчером; отсутствие = включён. */
  enabled?: boolean;
}

export const searchApi = {
  getAll: () => ipcRenderer.invoke('search:getAll') as Promise<SearchSettings>,
  getActive: () => ipcRenderer.invoke('search:getActive') as Promise<SearchProviderConfig | null>,
  add: (draft: SearchProviderDraft) =>
    ipcRenderer.invoke('search:add', draft) as Promise<SearchProviderConfig>,
  update: (id: string, draft: SearchProviderDraft) =>
    ipcRenderer.invoke('search:update', id, draft) as Promise<SearchProviderConfig>,
  remove: (id: string) => ipcRenderer.invoke('search:remove', id) as Promise<SearchSettings>,
  select: (id: string | null) => ipcRenderer.invoke('search:select', id) as Promise<SearchSettings>,
  // Тумблер раздела (свитчер на карточке): выключено ⇒ web_search неактивен.
  setEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('search:setEnabled', enabled) as Promise<SearchSettings>,
};

export type SearchApi = typeof searchApi;
