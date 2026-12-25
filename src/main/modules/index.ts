// ============================================
// MODULES — CRUD конфигурации провайдеров (main)
// ============================================
// main владеет настройками модулей в electron-store (ключ `modules`). renderer
// читает/меняет их только через IPC-домен `modules:` (см. ipc/modules.ts).
// Валидация и нормализация входа — здесь, на стороне main: renderer присылает
// «сырой» черновик из формы, main собирает из него корректный ProviderConfig,
// проставляет id и module, отклоняет невалидное.

import { randomUUID } from 'node:crypto';
import { store } from '../store';
import {
  isOpenCodePlan,
  isProviderKind,
  isTTSFormat,
  type ModuleAvailability,
  type ModuleId,
  type ModuleConfig,
  type ModulesSettings,
  type ProviderConfig,
  type ProviderKind,
} from './types';

// Пустое состояние модуля — список пуст, активного нет (без сидов: пайплайн
// неактивен, пока пользователь не добавит и не выберет провайдера).
function emptyModule(): ModuleConfig {
  return { providers: [], selectedId: null };
}

// Читаем карту модулей из стора, дополняя отсутствующие модули пустыми (на
// случай частично записанного/старого конфига).
function readSettings(): ModulesSettings {
  const stored = (store.get('modules') as Partial<ModulesSettings> | undefined) ?? {};
  return {
    stt: stored.stt ?? emptyModule(),
    llm: stored.llm ?? emptyModule(),
    tts: stored.tts ?? emptyModule(),
  };
}

function readModule(module: ModuleId): ModuleConfig {
  return readSettings()[module];
}

function writeModule(module: ModuleId, config: ModuleConfig): void {
  const settings = readSettings();
  settings[module] = config;
  store.set('modules', settings);
}

// --- Валидация / нормализация черновика из формы ---------------------------

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Field "${field}" is required`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('Expected a string');
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

// Общие поля модуля (language для stt, voice/format для tts, capability-флаги для
// llm), собранные из черновика. Кладём только релевантные текущему модулю.
// kind нужен исключениям TTS: у Deepgram модель = голос (voice не требуется),
// а формат его wire фиксирован (linear16/container=none) — форсим 'pcm', форма
// значения не присылает (тот же приём, что groq-wav в normalizeProvider).
function moduleExtras(
  module: ModuleId,
  draft: Record<string, unknown>,
  kind: ProviderKind,
): Partial<ProviderConfig> {
  if (module === 'stt') {
    return { language: optionalString(draft.language) };
  }
  if (module === 'tts') {
    if (kind === 'deepgram') return { format: 'pcm' };
    // Alibaba (qwen3-tts): голос обязателен, а wire отдаёт только PCM s16le
    // 24 кГц — формат форсим (та же логика, что deepgram/groq-wav).
    if (kind === 'alibaba') return { voice: requireString(draft.voice, 'voice'), format: 'pcm' };
    // Fish Audio: голос (reference_id) обязателен (поведение без него не
    // документировано), отдаём pcm/24000 — формат форсим (приём alibaba).
    if (kind === 'fishaudio') return { voice: requireString(draft.voice, 'voice'), format: 'pcm' };
    // Gemini (Interactions API): голос обязателен, запрашиваем l16/24000
    // (PCM без заголовка) — формат форсим (приём alibaba).
    if (kind === 'gemini') return { voice: requireString(draft.voice, 'voice'), format: 'pcm' };
    const format = draft.format;
    if (!isTTSFormat(format)) throw new Error('TTS format must be "pcm" or "mp3"');
    return { voice: requireString(draft.voice, 'voice'), format };
  }
  if (module === 'llm') {
    // Capability-флаги (function-calling / зрение). Опциональны: пишем только
    // если поле булево (default-on для tools резолвится потребителем).
    const extras: Partial<ProviderConfig> = {};
    if (typeof draft.supportsTools === 'boolean') extras.supportsTools = draft.supportsTools;
    if (typeof draft.supportsVision === 'boolean') extras.supportsVision = draft.supportsVision;
    return extras;
  }
  return {};
}

/**
 * Собрать валидный ProviderConfig из черновика формы. id передаётся (новый при
 * добавлении, существующий при обновлении). module и kind задают набор полей.
 * Бросает на любом невалидном/недостающем поле.
 */
function normalizeProvider(
  module: ModuleId,
  id: string,
  draft: Record<string, unknown>,
): ProviderConfig {
  const kind = draft.kind;
  if (!isProviderKind(kind)) throw new Error('Unknown provider kind');

  // xAI STT/TTS и Fish Audio STT — model-less эндпоинты (/v1/stt, /v1/tts xAI
  // и /v1/asr Fish Audio без параметра model, см. типы): поля Model в форме
  // нет, храним пустую строку.
  const modelless =
    (kind === 'xai' && module !== 'llm') || (kind === 'fishaudio' && module === 'stt');
  const base = {
    id,
    module,
    name: requireString(draft.name, 'name'),
    model: modelless ? (optionalString(draft.model) ?? '') : requireString(draft.model, 'model'),
    ...moduleExtras(module, draft, kind),
  };

  switch (kind) {
    case 'openai-compatible':
      return {
        ...base,
        kind,
        baseURL: requireString(draft.baseURL, 'baseURL'),
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    case 'openrouter':
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    case 'local':
      return {
        ...base,
        kind,
        baseURL: requireString(draft.baseURL, 'baseURL'),
        // ключ опционален для локального сервера
        apiKey: optionalString(draft.apiKey),
      };
    case 'elevenlabs':
      // Нативный доступ — нужен только ключ; доп-поля приходят через moduleExtras
      // по модулю: TTS → voice/format, STT → language. model общий (model_id).
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    case 'groq':
      // baseURL фиксирован (GROQ_BASE_URL). Особенность TTS: Groq отдаёт ТОЛЬКО
      // wav — форсим формат независимо от черновика,
      // чтобы инвариант держал main, а не форма.
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
        ...(module === 'tts' ? { format: 'wav' as const } : {}),
      };
    case 'ollama-cloud':
      // Hosted ollama.com: baseURL фиксирован, нужен только Bearer-ключ.
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    case 'opencode': {
      // Один kind на оба плана: plan выбирает baseURL/каталог (go | zen).
      if (!isOpenCodePlan(draft.plan)) throw new Error('OpenCode plan must be "go" or "zen"');
      return {
        ...base,
        kind,
        plan: draft.plan,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    }
    case 'ollama-lmstudio':
      // Локальные Ollama / LM Studio: только baseURL (ключа у них нет).
      return {
        ...base,
        kind,
        baseURL: requireString(draft.baseURL, 'baseURL'),
      };
    case 'mistral':
    case 'deepseek':
    case 'zai':
    case 'cerebras':
    case 'nvidia':
    case 'together':
    case 'fireworks':
    case 'moonshot':
    case 'minimax':
    case 'alibaba':
      // Брендовые OpenAI-совместимые с фиксированным baseURL — нужен только ключ.
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
    case 'deepgram':
    case 'xai':
    case 'openai':
    case 'gemini':
    case 'fishaudio':
      // Адрес провайдера фиксирован. Особенности формата и модели
      // учитывают modelless, moduleExtras и адаптеры.
      return {
        ...base,
        kind,
        apiKey: requireString(draft.apiKey, 'apiKey'),
      };
  }
}

function asDraft(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null)
    throw new Error('Provider payload must be an object');
  return value as Record<string, unknown>;
}

// --- Публичный API домена --------------------------------------------------

/** Полная карта модулей (для первичной гидрации UI). */
export function getAllModules(): ModulesSettings {
  return readSettings();
}

/** Список провайдеров модуля + выбранный. */
export function getModule(module: ModuleId): ModuleConfig {
  return readModule(module);
}

/** Добавить провайдера в модуль. Возвращает созданный конфиг (с id). */
export function addProvider(module: ModuleId, payload: unknown): ProviderConfig {
  const provider = normalizeProvider(module, randomUUID(), asDraft(payload));
  const config = readModule(module);
  config.providers.push(provider);
  writeModule(module, config);
  return provider;
}

/** Обновить существующего провайдера (по id). Возвращает обновлённый конфиг. */
export function updateProvider(module: ModuleId, id: string, payload: unknown): ProviderConfig {
  const config = readModule(module);
  const index = config.providers.findIndex((p) => p.id === id);
  if (index === -1) throw new Error('Provider not found');
  const provider = normalizeProvider(module, id, asDraft(payload));
  config.providers[index] = provider;
  writeModule(module, config);
  return provider;
}

/** Удалить провайдера. Если он был активным — выбор сбрасывается в null. */
export function removeProvider(module: ModuleId, id: string): ModuleConfig {
  const config = readModule(module);
  config.providers = config.providers.filter((p) => p.id !== id);
  if (config.selectedId === id) config.selectedId = null;
  writeModule(module, config);
  return config;
}

/** Выбрать активного провайдера (radio-семантика). null — снять выбор. */
export function selectProvider(module: ModuleId, id: string | null): ModuleConfig {
  const config = readModule(module);
  if (id !== null && !config.providers.some((p) => p.id === id)) {
    throw new Error('Provider not found');
  }
  config.selectedId = id;
  // Явный выбор через UI «Use this provider» включает модуль,
  // даже если его выключили на другой странице.
  if (id !== null && config.enabled === false) config.enabled = true;
  writeModule(module, config);
  return config;
}

/**
 * Включить/выключить модуль целиком (свитчер на карточке). Выбор
 * провайдера не трогается — включение возвращает модуль в строй как был.
 */
export function setModuleEnabled(module: ModuleId, enabled: boolean): ModuleConfig {
  const config = readModule(module);
  config.enabled = enabled;
  writeModule(module, config);
  return config;
}

// Провайдер, выбранный активным в конфиге модуля (без учёта тумблера enabled).
function selectedProvider(config: ModuleConfig): ProviderConfig | null {
  if (!config.selectedId) return null;
  return config.providers.find((p) => p.id === config.selectedId) ?? null;
}

/**
 * Доступность модуля — тристейт для статусов/модалок UI. Порядок
 * проверок: без выбранного провайдера модуль «не настроен» независимо от
 * тумблера (свитчер в UI и не показывается, пока нечего выключать).
 */
export function getModuleAvailability(module: ModuleId): ModuleAvailability {
  const config = readModule(module);
  if (!selectedProvider(config)) return 'not-configured';
  return config.enabled === false ? 'disabled' : 'active';
}

/**
 * Активный провайдер модуля (или null, если не выбран/не существует/модуль
 * выключен свитчером: для потребителей пайплайна выключенный модуль
 * неотличим от ненастроенного, различает только UI через getModuleAvailability).
 */
export function getActiveProvider(module: ModuleId): ProviderConfig | null {
  const config = readModule(module);
  if (config.enabled === false) return null;
  return selectedProvider(config);
}
