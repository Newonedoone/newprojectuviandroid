import { ipcRenderer } from 'electron';

// Конфигурация AI-провайдеров модулей STT/LLM/TTS (зеркало src/main/ipc/modules.ts,
// домен `modules:`). main владеет настройками в electron-store, renderer читает/
// меняет их только через эти каналы. Типы здесь самодостаточны (renderer не
// импортирует src/main — composite-проекты разведены) и структурно повторяют
// src/main/modules/types.ts: при правке формы провайдера держать в синхроне.

/** Три конфигурируемых модуля пайплайна (VAD локальный — не входит). */
export type ModuleId = 'stt' | 'llm' | 'tts';

/** Способ подключения провайдера. */
export type ProviderKind =
  | 'openai-compatible'
  | 'openrouter'
  | 'local'
  | 'elevenlabs'
  | 'groq'
  | 'ollama-cloud'
  | 'opencode'
  | 'ollama-lmstudio'
  | 'mistral'
  | 'deepseek'
  | 'zai'
  | 'cerebras'
  | 'nvidia'
  | 'together'
  | 'fireworks'
  | 'moonshot'
  | 'minimax'
  | 'deepgram'
  | 'xai'
  | 'openai'
  | 'gemini'
  | 'alibaba'
  | 'fishaudio';

/** Формат TTS-аудио (как декодировать в audio-bus). wav — ради Groq (отдаёт только его). */
export type TTSFormat = 'pcm' | 'mp3' | 'wav';

/** План OpenCode: Go (подписка) или Zen (pay-per-request) — разные baseURL/каталоги. */
export type OpenCodePlan = 'go' | 'zen';

// Общие поля любого провайдера (без id/module — это «черновик» из формы).
// Доп-поля модуля (language для stt, voice/format для tts) опциональны на базе.
interface ProviderDraftBase {
  name: string;
  model: string;
  language?: string;
  voice?: string;
  format?: TTSFormat;
  /** LLM: поддержка инструментов (function-calling). */
  supportsTools?: boolean;
  /** Поддержка изображений у выбранной языковой модели. */
  supportsVision?: boolean;
}

/** Черновик провайдера из формы (то, что renderer отдаёт в add/update). */
export type ProviderDraft =
  | (ProviderDraftBase & { kind: 'openai-compatible'; baseURL: string; apiKey: string })
  | (ProviderDraftBase & { kind: 'openrouter'; apiKey: string })
  | (ProviderDraftBase & { kind: 'local'; baseURL: string; apiKey?: string })
  | (ProviderDraftBase & { kind: 'elevenlabs'; apiKey: string })
  | (ProviderDraftBase & { kind: 'groq'; apiKey: string })
  | (ProviderDraftBase & { kind: 'ollama-cloud'; apiKey: string })
  | (ProviderDraftBase & { kind: 'opencode'; plan: OpenCodePlan; apiKey: string })
  | (ProviderDraftBase & { kind: 'ollama-lmstudio'; baseURL: string })
  | (ProviderDraftBase & { kind: 'mistral'; apiKey: string })
  | (ProviderDraftBase & { kind: 'deepseek'; apiKey: string })
  | (ProviderDraftBase & { kind: 'zai'; apiKey: string })
  | (ProviderDraftBase & { kind: 'cerebras'; apiKey: string })
  | (ProviderDraftBase & { kind: 'nvidia'; apiKey: string })
  | (ProviderDraftBase & { kind: 'together'; apiKey: string })
  | (ProviderDraftBase & { kind: 'fireworks'; apiKey: string })
  | (ProviderDraftBase & { kind: 'moonshot'; apiKey: string })
  | (ProviderDraftBase & { kind: 'minimax'; apiKey: string })
  // У xAI распознавание и синтез не требуют выбора модели. Форма передаёт
  // model: '' (поле Model в UI отсутствует), main хранит пустую строку.
  | (ProviderDraftBase & { kind: 'deepgram'; apiKey: string })
  | (ProviderDraftBase & { kind: 'xai'; apiKey: string })
  | (ProviderDraftBase & { kind: 'openai'; apiKey: string })
  // Gemini (LLM и TTS). Доступность API зависит от региона.
  | (ProviderDraftBase & { kind: 'gemini'; apiKey: string })
  // Alibaba Cloud Model Studio и qwencloud.com используют общий международный API.
  | (ProviderDraftBase & { kind: 'alibaba'; apiKey: string })
  // Fish Audio (STT + TTS). Нюанс: STT-эндпоинт model-less — форма
  // шлёт model: '' (поля Model в UI нет, как у xAI STT/TTS); TTS: model =
  // бэкенд-модель (заголовок), voice = reference_id голоса маркетплейса.
  | (ProviderDraftBase & { kind: 'fishaudio'; apiKey: string });

/** Сохранённый провайдер = черновик + присвоенные main id и module. */
export type ProviderConfig = ProviderDraft & { id: string; module: ModuleId };

/** Состояние модуля: список провайдеров + id выбранного активного (или null). */
export interface ModuleConfig {
  providers: ProviderConfig[];
  selectedId: string | null;
  /** Тумблер модуля: false — выключен свитчером; отсутствие = включён. */
  enabled?: boolean;
}

/** kind'ы с каталогом моделей для Autocomplete (см. main/modules/model-catalog.ts). */
export type SuggestionsKind =
  | 'openrouter'
  | 'elevenlabs'
  | 'groq'
  | 'ollama-cloud'
  | 'opencode'
  | 'ollama-lmstudio'
  | 'mistral'
  | 'deepseek'
  | 'zai'
  | 'cerebras'
  | 'nvidia'
  | 'together'
  | 'fireworks'
  | 'moonshot'
  | 'minimax'
  | 'deepgram'
  | 'xai'
  | 'openai'
  | 'gemini'
  | 'alibaba'
  | 'fishaudio';

/** Подсказки моделей: курируемые пресеты («Suggested») + живой каталог («All models»). */
export interface ModelSuggestions {
  suggested: string[];
  all: string[];
}

/**
 * Вариант голоса TTS: value — voice_id (хранится в провайдере), label —
 * человекочитаемое имя для дропдауна (у ElevenLabs id — непрозрачный хэш).
 */
export interface VoiceOption {
  value: string;
  label?: string;
}

/** Подсказки голосов TTS (Autocomplete поля Voice). */
export interface VoiceSuggestions {
  suggested: VoiceOption[];
  all: VoiceOption[];
}

/** kind'ы с подсказками голосов TTS (зеркало main/modules/model-catalog.ts). */
export type VoiceSuggestionsKind =
  | 'elevenlabs'
  | 'groq'
  | 'xai'
  | 'openai'
  | 'alibaba'
  | 'fishaudio'
  | 'gemini';

/** kind'ы с живой проверкой ключа (зеркало main/modules/key-validation.ts). */
export type ValidatableKeyKind =
  | 'elevenlabs'
  | 'openrouter'
  | 'gemini'
  | 'ollama-cloud'
  | 'alibaba';

/**
 * Вердикт проверки ключа: ok либо причина («ключ отвергнут» / «сеть недоступна» /
 * «ключ ElevenLabs ограничен переключателем Restrict Key»).
 */
export interface KeyValidationResult {
  ok: boolean;
  reason?: 'unauthorized' | 'unreachable' | 'restricted';
}

/** Полная карта настроек модулей. */
export type ModulesSettings = Record<ModuleId, ModuleConfig>;

export const modulesApi = {
  getAll: () => ipcRenderer.invoke('modules:getAll') as Promise<ModulesSettings>,
  get: (module: ModuleId) => ipcRenderer.invoke('modules:get', module) as Promise<ModuleConfig>,
  getActive: (module: ModuleId) =>
    ipcRenderer.invoke('modules:getActive', module) as Promise<ProviderConfig | null>,
  add: (module: ModuleId, draft: ProviderDraft) =>
    ipcRenderer.invoke('modules:add', module, draft) as Promise<ProviderConfig>,
  update: (module: ModuleId, id: string, draft: ProviderDraft) =>
    ipcRenderer.invoke('modules:update', module, id, draft) as Promise<ProviderConfig>,
  remove: (module: ModuleId, id: string) =>
    ipcRenderer.invoke('modules:remove', module, id) as Promise<ModuleConfig>,
  select: (module: ModuleId, id: string | null) =>
    ipcRenderer.invoke('modules:select', module, id) as Promise<ModuleConfig>,
  // Тумблер модуля (свитчер на карточке): выключенный модуль для
  // пайплайна = «нет активного провайдера», выбор провайдера сохраняется.
  setEnabled: (module: ModuleId, enabled: boolean) =>
    ipcRenderer.invoke('modules:setEnabled', module, enabled) as Promise<ModuleConfig>,
  // Для каталогов с авторизацией передаём apiKey. В extra передаём план
  // OpenCode или адрес локального сервера. При сетевой ошибке остаются пресеты.
  listModels: (module: ModuleId, kind: SuggestionsKind, apiKey?: string, extra?: string) =>
    ipcRenderer.invoke(
      'modules:listModels',
      module,
      kind,
      apiKey,
      extra,
    ) as Promise<ModelSuggestions>,
  // Подсказки голосов TTS поля Voice: apiKey нужен живым
  // спискам ElevenLabs/xAI/Fish Audio; OpenAI/Groq/Alibaba — статические
  // пресеты. Ошибки сети не реджектят — придут пресеты (возможно, с пустым all).
  listVoices: (kind: VoiceSuggestionsKind, apiKey?: string) =>
    ipcRenderer.invoke('modules:listVoices', kind, apiKey) as Promise<VoiceSuggestions>,
  // Живая проверка API-ключа для мастера настройки: в отличие от
  // подсказок, ошибки не глотаются — вердикт различает unauthorized/unreachable.
  validateKey: (kind: ValidatableKeyKind, apiKey: string) =>
    ipcRenderer.invoke('modules:validateKey', kind, apiKey) as Promise<KeyValidationResult>,
};

export type ModulesApi = typeof modulesApi;
