// ============================================
// SEARCH — CRUD конфигурации провайдеров веб-поиска (main)
// ============================================
// main владеет настройками раздела Web Search в electron-store (ключ `search`).
// renderer читает/меняет их только через IPC-домен `search:` (см. ipc/search.ts).
// Валидация и нормализация входа — здесь: renderer присылает «сырой» черновик из
// формы, main собирает из него корректный SearchProviderConfig, проставляет id,
// отклоняет невалидное. Зеркалит подход src/main/modules/index.ts, но домен
// отдельный (провайдеры поиска структурно иные — см. search/types.ts).

import { randomUUID } from 'node:crypto';
import { store } from '../store';
import { isSearchProviderKind, type SearchProviderConfig, type SearchSettings } from './types';

// Пустое состояние — нет добавленных провайдеров, выбор не сделан (web_search тогда
// неактивен: бесплатного дефолта нет, нужен выбранный провайдер).
function emptySettings(): SearchSettings {
  return { providers: [], selectedId: null };
}

function readSettings(): SearchSettings {
  const stored = store.get('search') as Partial<SearchSettings> | undefined;
  if (!stored) return emptySettings();
  return {
    providers: stored.providers ?? [],
    selectedId: stored.selectedId ?? null,
    // Тумблер раздела: отсутствие записи = включён.
    ...(stored.enabled !== undefined ? { enabled: stored.enabled } : {}),
  };
}

function writeSettings(settings: SearchSettings): void {
  store.set('search', settings);
}

// --- Валидация / нормализация черновика из формы ---------------------------

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Field "${field}" is required`);
  }
  return value.trim();
}

/**
 * Собрать валидный SearchProviderConfig из черновика формы. id передаётся (новый при
 * добавлении, существующий при обновлении). kind задаёт набор полей авторизации/URL.
 * Бросает на любом невалидном/недостающем поле.
 */
function normalizeProvider(id: string, draft: Record<string, unknown>): SearchProviderConfig {
  const kind = draft.kind;
  if (!isSearchProviderKind(kind)) throw new Error('Unknown search provider kind');
  const name = requireString(draft.name, 'name');

  switch (kind) {
    // Ключевые kind'ы: brave/tavily/firecrawl + ollama/minimax (тот же
    // ключ, что у их LLM-kind'ов в Modules).
    case 'brave':
    case 'tavily':
    case 'firecrawl':
    case 'ollama':
    case 'minimax':
      return { id, kind, name, apiKey: requireString(draft.apiKey, 'apiKey') };
    case 'xai':
      // xAI agentic search: ключ + модель, ведущая поисковый цикл (см. types.ts).
      return {
        id,
        kind,
        name,
        apiKey: requireString(draft.apiKey, 'apiKey'),
        model: requireString(draft.model, 'model'),
      };
    case 'searxng':
      return { id, kind, name, baseURL: requireString(draft.baseURL, 'baseURL') };
  }
}

function asDraft(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null)
    throw new Error('Search provider payload must be an object');
  return value as Record<string, unknown>;
}

// --- Публичный API домена --------------------------------------------------

/** Состояние раздела (список добавленных провайдеров + выбранный). */
export function getSearchSettings(): SearchSettings {
  return readSettings();
}

/** Добавить провайдера. Возвращает созданный конфиг (с id). */
export function addSearchProvider(payload: unknown): SearchProviderConfig {
  const provider = normalizeProvider(randomUUID(), asDraft(payload));
  const settings = readSettings();
  settings.providers.push(provider);
  writeSettings(settings);
  return provider;
}

/** Обновить существующего провайдера (по id). Возвращает обновлённый конфиг. */
export function updateSearchProvider(id: string, payload: unknown): SearchProviderConfig {
  const settings = readSettings();
  const index = settings.providers.findIndex((p) => p.id === id);
  if (index === -1) throw new Error('Search provider not found');
  const provider = normalizeProvider(id, asDraft(payload));
  settings.providers[index] = provider;
  writeSettings(settings);
  return provider;
}

/** Удалить провайдера. Если он был активным — выбор сбрасывается в null (поиск неактивен). */
export function removeSearchProvider(id: string): SearchSettings {
  const settings = readSettings();
  settings.providers = settings.providers.filter((p) => p.id !== id);
  if (settings.selectedId === id) settings.selectedId = null;
  writeSettings(settings);
  return settings;
}

/** Выбрать активного провайдера (radio-семантика). null — снять выбор (поиск неактивен). */
export function selectSearchProvider(id: string | null): SearchSettings {
  const settings = readSettings();
  if (id !== null && !settings.providers.some((p) => p.id === id)) {
    throw new Error('Search provider not found');
  }
  settings.selectedId = id;
  // Явный выбор провайдера при выключенном тумблере включает раздел обратно
  // (калька modules): иначе выбор молча не давал бы эффекта.
  if (id !== null && settings.enabled === false) settings.enabled = true;
  writeSettings(settings);
  return settings;
}

/**
 * Включить/выключить веб-поиск целиком (свитчер на карточке). Выбор
 * провайдера не трогается — включение возвращает раздел в строй как был.
 */
export function setSearchEnabled(enabled: boolean): SearchSettings {
  const settings = readSettings();
  settings.enabled = enabled;
  writeSettings(settings);
  return settings;
}

/**
 * Возвращаем выбранного провайдера, пока поиск включён. При null инструмент
 * web_search проверяет isSearchDisabled, чтобы подсказать, нужно ли включить
 * раздел или выбрать провайдера.
 */
export function getActiveSearchProvider(): SearchProviderConfig | null {
  const settings = readSettings();
  if (settings.enabled === false) return null;
  if (!settings.selectedId) return null;
  return settings.providers.find((p) => p.id === settings.selectedId) ?? null;
}

/**
 * Раздел выключен свитчером ПРИ выбранном провайдере: web_search
 * отличает этот случай от «не настроен», чтобы модель дала пользователю точный
 * совет («включи», а не «настрой»).
 */
export function isSearchDisabled(): boolean {
  const settings = readSettings();
  return settings.enabled === false && settings.selectedId !== null;
}
