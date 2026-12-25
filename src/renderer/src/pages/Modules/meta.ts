import { IconBrain, IconMicrophone, IconVolume, type Icon } from '@tabler/icons-react';
import type { ModuleId, ProviderKind } from './types';

// Тексты карточек находятся в локалях modules. Названия провайдеров оставляем
// в исходном написании.

export interface ModuleMeta {
  id: ModuleId;
  icon: Icon;
}

export const MODULES: ModuleMeta[] = [
  { id: 'stt', icon: IconMicrophone },
  { id: 'llm', icon: IconBrain },
  { id: 'tts', icon: IconVolume },
];

// Общий порядок провайдеров для Modules и мастера настройки. В списке каждого
// модуля только поддерживаемые адаптеры. Универсальные формы идут последними.
export const KINDS_BY_MODULE: Record<ModuleId, ProviderKind[]> = {
  stt: [
    'elevenlabs',
    'fishaudio',
    'deepgram',
    'openai',
    'groq',
    'openrouter',
    'mistral',
    'together',
    'xai',
    'alibaba',
    'openai-compatible',
    'local',
  ],
  llm: [
    'openrouter',
    'openai',
    'xai',
    'gemini',
    'ollama-cloud',
    'opencode',
    'groq',
    'deepseek',
    'zai',
    'mistral',
    'cerebras',
    'nvidia',
    'together',
    'fireworks',
    'moonshot',
    'minimax',
    'alibaba',
    'openai-compatible',
    'local',
    'ollama-lmstudio',
  ],
  tts: [
    'elevenlabs',
    'fishaudio',
    'deepgram',
    'openai',
    'xai',
    'alibaba',
    'gemini',
    'openrouter',
    'groq',
    'openai-compatible',
    'local',
  ],
};

// Условия бесплатного доступа различаются даже между модулями одного провайдера.
// Показываем пометку только там, где квоты хватает для обычного запроса Uvi.
// Для LLM проверяем полный промпт с инструментами и задержку до начала ответа.
export const FREE_TIER_KINDS: Record<ModuleId, readonly ProviderKind[]> = {
  stt: ['elevenlabs', 'fishaudio', 'deepgram', 'groq', 'mistral', 'alibaba'],
  llm: ['gemini', 'alibaba'],
  tts: ['elevenlabs', 'fishaudio', 'deepgram', 'alibaba', 'groq'],
};

export function hasFreeTier(module: ModuleId, kind: ProviderKind): boolean {
  return FREE_TIER_KINDS[module].includes(kind);
}

/** kind'ы с каталогом моделей (Autocomplete поля Model) — зеркало SuggestionsKind. */
const CATALOG_KINDS = [
  'openrouter',
  'elevenlabs',
  'groq',
  'ollama-cloud',
  'opencode',
  'ollama-lmstudio',
  'mistral',
  'deepseek',
  'zai',
  'cerebras',
  'nvidia',
  'together',
  'fireworks',
  'moonshot',
  'minimax',
  'deepgram',
  'xai',
  'openai',
  'gemini',
  'alibaba',
  'fishaudio',
] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];

// Остальные kind — свободный ввод, подсказки для них не фетчим.
export function hasModelCatalog(kind: ProviderKind): kind is CatalogKind {
  return (CATALOG_KINDS as readonly string[]).includes(kind);
}

// kind'ы, чей каталог моделей требует API-ключ (фетч по живому вводу с debounce).
// Публичные каталоги (openrouter/ollama-cloud/opencode/nvidia/deepgram) сюда не входят.
const KEY_GATED_CATALOG_KINDS: readonly ProviderKind[] = [
  'elevenlabs',
  'groq',
  'mistral',
  'deepseek',
  'zai',
  'cerebras',
  'together',
  'fireworks',
  'moonshot',
  'minimax',
  'xai',
  'openai',
  'gemini',
  'alibaba',
];

export function catalogNeedsApiKey(kind: ProviderKind): boolean {
  return KEY_GATED_CATALOG_KINDS.includes(kind);
}

// Debounce живого ввода API-ключа (ElevenLabs): не дёргаем сеть на каждый символ
// и на явных огрызках ключа.
export const API_KEY_FETCH_DEBOUNCE_MS = 600;
export const API_KEY_MIN_LENGTH = 16;

export const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = {
  'openai-compatible': 'OpenAI-compatible',
  openrouter: 'OpenRouter',
  // «(OpenAI-compatible)» в подписи — существенно: адаптеры говорят с локальным
  // сервером ТОЛЬКО по OpenAI-протоколу (chat/completions, /audio/*), и без
  // пометки пользователь мог решить, что поддерживается какой-то иной формат.
  local: 'Local (OpenAI-compatible)',
  elevenlabs: 'ElevenLabs',
  groq: 'Groq',
  'ollama-cloud': 'Ollama Cloud',
  opencode: 'OpenCode',
  'ollama-lmstudio': 'Ollama / LM Studio Local',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  zai: 'Z.AI (GLM)',
  cerebras: 'Cerebras',
  nvidia: 'NVIDIA',
  together: 'Together AI',
  fireworks: 'Fireworks AI',
  moonshot: 'Moonshot (Kimi)',
  minimax: 'MiniMax',
  deepgram: 'Deepgram',
  xai: 'xAI (Grok)',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  // Один kind на оба кабинета (Model Studio и qwencloud.com — API и ключи общие);
  // оба бренда в подписи, чтобы пользователь любого кабинета узнал «свой».
  alibaba: 'Alibaba Cloud / Qwen Cloud',
  fishaudio: 'Fish Audio',
};
