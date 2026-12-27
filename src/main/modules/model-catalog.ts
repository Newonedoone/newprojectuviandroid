// Подсказки для форм Modules и мастера настройки. Пресеты доступны сразу,
// полный список дополняем ответом провайдера. Поле допускает ручной ввод.
// При ошибке запроса сохраняем пресеты. Проверка ключа для мастера выполняется
// отдельно в key-validation.ts, так как некоторые каталоги публичны.
//
// OpenRouter размечает модальности. У Groq только LLM получает живой список,
// у ElevenLabs он есть для TTS. Разделяем кэш по ключу там, где ответ зависит
// от аккаунта. Для неполных каталогов см. INTERSECTION_OPT_OUT.

import { net } from 'electron';
import {
  CEREBRAS_BASE_URL,
  DEEPGRAM_BASE_URL,
  DEEPSEEK_BASE_URL,
  ELEVENLABS_BASE_URL,
  FISHAUDIO_BASE_URL,
  GEMINI_NATIVE_BASE_URL,
  FIREWORKS_BASE_URL,
  GROQ_BASE_URL,
  ALIBABA_BASE_URL,
  MINIMAX_BASE_URL,
  MISTRAL_BASE_URL,
  MOONSHOT_BASE_URL,
  NVIDIA_BASE_URL,
  OLLAMA_CLOUD_BASE_URL,
  OPENAI_API_BASE_URL,
  OPENCODE_BASE_URLS,
  OPENROUTER_BASE_URL,
  TOGETHER_BASE_URL,
  XAI_BASE_URL,
  ZAI_BASE_URL,
  isOpenCodePlan,
  type ModuleId,
} from './types';

/** Подсказки моделей для Autocomplete: курируемые + полный живой каталог. */
export interface ModelSuggestions {
  /** Курируемые пресеты (группа «Suggested» сверху). */
  suggested: string[];
  /** Живой каталог провайдера (группа «All models»; пуст без сети/ключа). */
  all: string[];
}

/** kind'ы, у которых есть каталог моделей (остальные — свободный ввод). */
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

const SUGGESTIONS_KINDS: readonly SuggestionsKind[] = [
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
];

export function isSuggestionsKind(x: unknown): x is SuggestionsKind {
  return typeof x === 'string' && (SUGGESTIONS_KINDS as readonly string[]).includes(x);
}

// В начале списка LLM ставим быстрые модели с поддержкой изображений и инструментов.
// При обновлении проверяем задержку с системным промптом, набором инструментов
// и картинкой. Длинные рассуждения особенно заметны в голосовом режиме.
const PRESETS: Record<SuggestionsKind, Record<ModuleId, string[]>> = {
  openrouter: {
    // При синтезе ElevenLabs через OpenRouter нужен voice_id ElevenLabs.
    stt: [
      'elevenlabs/scribe-v2',
      'openai/whisper-large-v3-turbo',
      'nvidia/parakeet-tdt-0.6b-v3',
      'microsoft/mai-transcribe-1.5',
    ],
    // Для DeepSeek через OpenRouter оставляем настройки рассуждений провайдера.
    // Разница в задержке укладывалась в разброс между серверами.
    llm: [
      'deepseek/deepseek-v4.1-flash-1214',
      'deepseek/deepseek-v4.1-flash-1017',
      'deepseek/deepseek-v4.1-flash',
      'google/gemini-3.5-flash-lite',
      'google/gemini-3.1-flash-lite',
      'openai/gpt-5.6-luna',
      'anthropic/claude-haiku-4.5',
      'openai/gpt-5.4-mini',
      'mistralai/mistral-small-2603',
      'openai/gpt-5.4-nano',
      'x-ai/grok-4.20',
      'openai/gpt-5.3-codex',
    ],
    // Для Gemini TTS через OpenRouter используем pcm. При запросе mp3
    // провайдер отвечал 400, а синтез через прямой адаптер начинался быстрее.
    tts: [
      'elevenlabs/eleven-flash-v2.5',
      'elevenlabs/eleven-multilingual-v2',
      'x-ai/grok-voice-tts-1.0',
      'google/gemini-3.8-flash-lite-tts',
      'google/gemini-3.8-flash-tts',
    ],
  },
  elevenlabs: {
    stt: ['scribe_v2', 'scribe_v1', 'scribe_v1_experimental'],
    llm: [], // ElevenLabs не LLM-провайдер (kind в модуле LLM не предлагается)
    // Flash выбран для короткой задержки до начала речи.
    tts: ['eleven_flash_v2_5', 'eleven_flash_v2', 'eleven_multilingual_v2'],
  },
  // Каталог Groq не разделяет модальности. Для речи используем пресеты.
  // Полный запрос с инструментами может превышать минутный лимит LLM на
  // бесплатном тарифе, поэтому в FREE_TIER_KINDS его нет.
  groq: {
    stt: ['whisper-large-v3-turbo', 'whisper-large-v3'],
    llm: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    tts: ['canopylabs/orpheus-v1-english', 'canopylabs/orpheus-arabic-saudi'],
  },
  // Ollama Cloud принимает ID из облачного каталога без суффикса -cloud.
  'ollama-cloud': {
    stt: [],
    llm: ['gemma4:31b', 'gpt-oss:120b', 'glm-5.2', 'kimi-k2.6'],
    tts: [],
  },
  // Здесь модели плана Go. Для Zen в listModelSuggestions подставляем
  // OPENCODE_ZEN_LLM_PRESETS. Протокол конкретной модели выбирается в agent/loop.ts.
  opencode: {
    stt: [],
    llm: [
      'muse-spark-1.3-contributor',
      'claude-haiku-5-5',
      'gpt-6-luna',
      'grok-4.7',
      'minimax-m3',
      'kimi-k3',
      'qwen3.8-flash',
      'glm-5.2',
      'qwen3.7-max',
    ],
    tts: [],
  },
  // Локальные Ollama / LM Studio: пресетов нет — что установлено, знает только
  // локальный сервер (живой список по baseURL из формы).
  'ollama-lmstudio': { stt: [], llm: [], tts: [] },
  // У Mistral предпочитаем алиасы -latest. Для STT нужен Voxtral Mini Transcribe.
  // Чат-модели voxtral-small принимают звук, но не подходят для /audio/transcriptions.
  mistral: {
    stt: ['voxtral-mini-latest'],
    llm: [
      'mistral-small-latest',
      'ministral-14b-latest',
      'ministral-8b-latest',
      'mistral-large-latest',
      'mistral-medium-latest',
    ],
    tts: [],
  },
  // Используем имена из каталога DeepSeek. Алиасы могут работать и при этом
  // исчезать из Suggested после пересечения со списком /models.
  deepseek: { stt: [], llm: ['deepseek-flash', 'deepseek-v4-pro'], tts: [] },
  // Часть доступных моделей GLM отсутствует в /models. См. INTERSECTION_OPT_OUT.
  zai: {
    stt: [],
    llm: ['glm-4.6v-flash', 'glm-5v-turbo', 'glm-5.2', 'glm-4.7-flash', 'glm-4.5-flash'],
    tts: [],
  },
  // У Cerebras список часто меняется, проверяем пресеты по каталогу.
  cerebras: { stt: [], llm: ['gpt-oss-120b', 'qwen-3.8-27b'], tts: [] },
  // Для NVIDIA проверяйте работу с изображением вместе с системным промптом.
  // Например, llama-3.2-11b-vision отклоняла именно такое сочетание.
  nvidia: {
    stt: [],
    llm: ['google/gemma-4-31b-it', 'nvidia/nemotron-3-super-120b-a12b', 'openai/gpt-oss-20b'],
    tts: [],
  },
  // Together возвращает общий каталог для serverless и выделенных инстансов.
  // Пресеты выбираем из serverless. Для Muse-Glimmer задержку рассуждений
  // ограничивает providerOptionsFor в agent/loop.ts.
  together: {
    // Для STT отбираем записи с типом transcribe.
    stt: ['openai/whisper-large-v3', 'nvidia/parakeet-tdt-0.6b-v3'],
    llm: [
      'deepseek-ai/DeepSeek-V4.1-Flash',
      'Qwen/Qwen3.5-9B',
      'meta-models/Muse-Glimmer-30B',
      'zai-org/GLM-5.2',
    ],
    tts: [],
  },
  // У Fireworks проверяем флаги чата, изображений и инструментов, а также
  // поддержку параметров рассуждения из providerOptionsFor.
  fireworks: {
    stt: [],
    llm: [
      'accounts/fireworks/models/deepseek-v4p1-flash-1017',
      'accounts/fireworks/models/minimax-m3p1-flash',
      'accounts/fireworks/models/deepseek-v4p1-flash',
    ],
    tts: [],
  },
  // У Moonshot используем явные имена моделей. Алиас kimi-latest не поддерживается.
  moonshot: {
    stt: [],
    llm: ['kimi-k2.6', 'kimi-k3', 'kimi-k2.7-code'],
    tts: [],
  },
  // MiniMax: мультимодальных в каталоге нет — быстрые (highspeed) вверх.
  minimax: {
    stt: [],
    llm: ['MiniMax-M2.7-highspeed', 'MiniMax-M2.7', 'MiniMax-M3'],
    tts: [],
  },
  // У Deepgram используем алиасы. Для TTS голос определяется моделью.
  deepgram: {
    stt: ['nova-3', 'nova-2'],
    llm: [],
    tts: ['aura-2-thalia-en', 'aura-2-asteria-en', 'aura-2-orion-en'],
  },
  // У xAI выбор модели нужен для LLM. Голоса TTS перечислены в VOICE_PRESETS.
  xai: {
    stt: [],
    llm: ['grok-4.20-non-reasoning', 'grok-4.20', 'grok-latest'],
    tts: [],
  },
  // Первыми предлагаем быстрые модели с поддержкой изображений и инструментов.
  // Параметры рассуждений для отдельных семейств задаёт agent/loop.ts.
  openai: {
    stt: ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1'],
    llm: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5.5', 'gpt-4o-mini'],
    tts: ['gpt-4o-mini-tts', 'tts-1'],
  },
  // Для Gemini выбираем стабильные алиасы и быстрые модели Flash.
  // При проверке зрения учитываем вызовы инструментов вместо ответа по изображению.
  gemini: {
    stt: [],
    llm: [
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-pro-latest',
    ],
    // Версия lite быстрее начинает воспроизведение.
    tts: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
  },
  // DashScope. Для STT нужен синхронный ASR в compatible-mode.
  // Для TTS используем модели с поддержкой SSE без обязательного образца голоса.
  // Включение рассуждений LLM контролирует адаптер в agent/loop.ts.
  alibaba: {
    stt: ['qwen3-asr-flash'],
    llm: [
      'deepseek-v4.1-flash',
      'deepseek-v4.1-flash-1017',
      'qwen3.6-flash',
      'qwen-flash',
      'qwen3.7-flash',
      'qwen3.7-plus',
      'qwen3.7-max',
    ],
    tts: ['qwen3-tts-flash'],
  },
  // У Fish Audio модель TTS задаётся заголовком model. У STT нет параметра
  // модели. Доступные голоса запрашивает fetchFishAudioVoices.
  fishaudio: {
    stt: [],
    llm: [],
    tts: ['s2.1-pro-free', 's2.1-pro', 's2-pro', 's1'],
  },
};

/**
 * Не пересекаем пресеты с неполным каталогом. Z.AI может пропускать flash,
 * а у Deepgram и xAI вместо алиасов приходят полные ID. Для Alibaba исключение
 * нужно только в STT, где каталог возвращает датированные версии вместо алиаса.
 */
const INTERSECTION_OPT_OUT: ReadonlySet<string> = new Set([
  'zai',
  'deepgram',
  'xai',
  'alibaba:stt',
]);

// Список плана Zen отличается от Go. Выбираем его по настройке формы.
const OPENCODE_ZEN_LLM_PRESETS: string[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'claude-haiku-4-5',
  'gpt-5.4-mini',
  'claude-sonnet-5',
  'glm-5.2',
  'kimi-k2.6',
];

// ------------------------------------------------------------ кэш сырых фетчей

// Каталоги меняются редко — часа кэша достаточно, чтобы повторные открытия
// модалок были мгновенными и не долбили API.
const CACHE_TTL_MS = 60 * 60 * 1000;

interface OpenRouterModel {
  id: string;
  input: string[];
  output: string[];
}

let orCache: { ts: number; models: OpenRouterModel[] } | null = null;
let elCache: { ts: number; models: string[] } | null = null;
// In-flight дедуп: параллельные вызовы (два модуля подряд) ждут один запрос.
let orInFlight: Promise<OpenRouterModel[]> | null = null;
let elInFlight: Promise<string[]> | null = null;

function asStringArray(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [];
}

// Полный каталог OpenRouter одним запросом (все модальности) — обслуживает все
// три модуля из кэша.
async function fetchOpenRouterCatalog(): Promise<OpenRouterModel[]> {
  if (orCache && Date.now() - orCache.ts < CACHE_TTL_MS) return orCache.models;
  if (orInFlight) return orInFlight;
  orInFlight = (async () => {
    const res = await net.fetch(`${OPENROUTER_BASE_URL}/models?output_modalities=all`);
    if (!res.ok) throw new Error(`OpenRouter models: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: unknown };
    const models: OpenRouterModel[] = [];
    for (const x of Array.isArray(json.data) ? json.data : []) {
      if (!x || typeof x !== 'object') continue;
      const m = x as Record<string, unknown>;
      const arch =
        m.architecture && typeof m.architecture === 'object'
          ? (m.architecture as Record<string, unknown>)
          : null;
      if (typeof m.id !== 'string' || !arch) continue;
      models.push({
        id: m.id,
        input: asStringArray(arch.input_modalities),
        output: asStringArray(arch.output_modalities),
      });
    }
    orCache = { ts: Date.now(), models };
    return models;
  })().finally(() => {
    orInFlight = null;
  });
  return orInFlight;
}

// Живой список TTS-моделей ElevenLabs. Без ключа и без кэша — пусто (см. шапку).
async function fetchElevenLabsTTSModels(apiKey?: string): Promise<string[]> {
  if (elCache && Date.now() - elCache.ts < CACHE_TTL_MS) return elCache.models;
  const key = apiKey?.trim();
  if (!key) return [];
  if (elInFlight) return elInFlight;
  elInFlight = (async () => {
    const res = await net.fetch(`${ELEVENLABS_BASE_URL}/v1/models`, {
      headers: { 'xi-api-key': key },
    });
    if (!res.ok) throw new Error(`ElevenLabs models: HTTP ${res.status}`);
    const json = (await res.json()) as unknown;
    const models: string[] = [];
    for (const x of Array.isArray(json) ? json : []) {
      if (!x || typeof x !== 'object') continue;
      const m = x as Record<string, unknown>;
      // Каталог TTS: берём только модели с флагом синтеза (у deprecated/чужих он false).
      if (typeof m.model_id === 'string' && m.can_do_text_to_speech !== false) {
        models.push(m.model_id);
      }
    }
    elCache = { ts: Date.now(), models };
    return models;
  })().finally(() => {
    elInFlight = null;
  });
  return elInFlight;
}

// ------------------------------------------------- generic OpenAI-список моделей

// Groq/Ollama Cloud/OpenCode/локальные серверы отдают стандартный OpenAI-список
// (`{data: [{id}]}`) — один фетчер на всех, кэш по URL+ключу. TTL передаётся:
// облачные каталоги меняются редко (1 ч), локальный — чаще (пользователь ставит
// модели; 5 мин).
const LOCAL_CACHE_TTL_MS = 5 * 60 * 1000;

const oaiListCache = new Map<string, { ts: number; ids: string[] }>();
const oaiInFlight = new Map<string, Promise<string[]>>();

/** Доп-настройки фетча списка моделей (для провайдеров с размеченным каталогом). */
interface FetchModelIdsOpts {
  /**
   * Фильтр СЫРЫХ элементов списка до извлечения id — для каталогов с разметкой
   * (Together размечает `type`: chat/image/video/audio/…). Надёжнее blocklist-эвристик.
   */
  itemFilter?: (item: Record<string, unknown>) => boolean;
  /** Суффикс ключа кэша — если один URL фетчится с разными itemFilter. */
  cacheTag?: string;
}

async function fetchOpenAIModelIds(
  url: string,
  apiKey: string | undefined,
  ttlMs: number,
  opts?: FetchModelIdsOpts,
): Promise<string[]> {
  const cacheKey = `${url}|${apiKey ?? ''}|${opts?.cacheTag ?? ''}`;
  const cached = oaiListCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < ttlMs) return cached.ids;
  const inFlight = oaiInFlight.get(cacheKey);
  if (inFlight) return inFlight;
  const promise = (async () => {
    const res = await net.fetch(url, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
    if (!res.ok) throw new Error(`models list: HTTP ${res.status} (${url})`);
    const json = (await res.json()) as unknown;
    // OpenAI возвращает {data: [...]}, Together — массив, xAI — {models: [...]}.
    const wrapped = json as { data?: unknown; models?: unknown };
    const rawList = Array.isArray(json) ? json : (wrapped.data ?? wrapped.models ?? []);
    // В ответе могут повторяться ID. Mantine Autocomplete требует уникальных значений.
    const unique = new Set<string>();
    for (const x of Array.isArray(rawList) ? rawList : []) {
      if (!x || typeof x !== 'object') continue;
      const item = x as Record<string, unknown>;
      if (typeof item.id !== 'string') continue;
      if (opts?.itemFilter && !opts.itemFilter(item)) continue;
      unique.add(item.id as string);
    }
    const ids = [...unique].sort((a, b) => a.localeCompare(b));
    oaiListCache.set(cacheKey, { ts: Date.now(), ids });
    return ids;
  })().finally(() => {
    oaiInFlight.delete(cacheKey);
  });
  oaiInFlight.set(cacheKey, promise);
  return promise;
}

// Blocklist audio/guard-моделей в LLM-списке Groq: пресетные id + подстраховка
// по подстрокам. Это косметика подсказок, НЕ классификатор (см. шапку) — промах
// просто оставит лишнюю строку в дропдауне.
const GROQ_AUDIO_ID_RE = /whisper|tts|orpheus|playai|guard/i;

// Аналогичный blocklist не-чатовых моделей в LLM-списке Mistral (voxtral — STT,
// embed/moderation/ocr — не наши модули). Тоже косметика подсказок.
const MISTRAL_NON_CHAT_ID_RE = /voxtral|embed|moderation|ocr/i;

// В каталоге NVIDIA есть только ID без разметки по назначению. По фрагментам
// ID убираем из подсказок, например, модели эмбеддингов, перевода и OCR.
// Фильтр приблизительный и не ограничивает ручной ввод.
const NVIDIA_NON_CHAT_ID_RE =
  /embed|rerank|guard|safety|translate|reward|retriev|parse|detector|nvclip|gliner|deplot|kosmos|bge/i;

// OpenAI: /v1/models тоже голый (без модальностей) — фильтр на модули эвристикой
// по id. STT — whisper/
// transcribe МИНУС realtime-варианты (gpt-realtime-whisper — WS-модель, не наш
// wire); TTS — tts-семейство; LLM — всё минус аудио/картинки/видео/эмбеддинги/
// модерация/поиск (search-preview — спец-модели) /legacy-completions.
const OPENAI_STT_ID_RE = /whisper|transcribe/i;
const OPENAI_TTS_ID_RE = /tts/i;
const OPENAI_REALTIME_ID_RE = /realtime/i;
const OPENAI_NON_CHAT_ID_RE =
  /whisper|transcribe|tts|audio|realtime|embedding|moderation|image|dall-e|sora|search|babbage|davinci|instruct/i;

// Для LLM в общем каталоге DashScope отсеиваем по ID модели других
// модальностей и специализированные сервисы с несовместимыми параметрами.
const ALIBABA_NON_CHAT_ID_RE =
  /tts|asr|omni|realtime|image|video|wan|livetranslate|mt-|embed|rerank|ocr|guard|moderation|character|tingwu/i;

// --------------------------------------------------- Deepgram / xAI

// Каталог Deepgram: публичный GET /v1/models, уже разбит на {stt, tts}. Берём
// canonical_name с дедупом: STT-записи пер-языковые (408 записей → ~40 уникальных
// имён), TTS-имена уникальны и есть суть голоса (aura-2-*). Один фетч на оба модуля.
interface DeepgramCatalog {
  stt: string[];
  tts: string[];
}

let dgCache: { ts: number; catalog: DeepgramCatalog } | null = null;
let dgInFlight: Promise<DeepgramCatalog> | null = null;

async function fetchDeepgramCatalog(): Promise<DeepgramCatalog> {
  if (dgCache && Date.now() - dgCache.ts < CACHE_TTL_MS) return dgCache.catalog;
  if (dgInFlight) return dgInFlight;
  dgInFlight = (async () => {
    const res = await net.fetch(`${DEEPGRAM_BASE_URL}/v1/models`);
    if (!res.ok) throw new Error(`Deepgram models: HTTP ${res.status}`);
    const json = (await res.json()) as { stt?: unknown; tts?: unknown };
    const canonicalNames = (list: unknown): string[] => {
      const unique = new Set<string>();
      for (const x of Array.isArray(list) ? list : []) {
        if (!x || typeof x !== 'object') continue;
        const name = (x as Record<string, unknown>).canonical_name;
        if (typeof name === 'string' && name) unique.add(name);
      }
      return [...unique].sort((a, b) => a.localeCompare(b));
    };
    const catalog = { stt: canonicalNames(json.stt), tts: canonicalNames(json.tts) };
    dgCache = { ts: Date.now(), catalog };
    return catalog;
  })().finally(() => {
    dgInFlight = null;
  });
  return dgInFlight;
}

// Подсказки голосов TTS.

/**
 * Вариант голоса: value — то, что хранится в провайдере и уходит в API
 * (voice_id), label — человекочитаемое имя для дропдауна (у ElevenLabs id —
 * непрозрачный хэш, без имени список бесполезен). label может отсутствовать
 * (статические пресеты, где id и есть имя).
 */
export interface VoiceOption {
  value: string;
  label?: string;
}

/** Подсказки голосов TTS: пресеты + живой каталог (Autocomplete поля Voice). */
export interface VoiceSuggestions {
  suggested: VoiceOption[];
  all: VoiceOption[];
}

/** kind'ы с подсказками голосов TTS (остальные — свободный ввод, как раньше). */
export type VoiceSuggestionsKind =
  | 'elevenlabs'
  | 'groq'
  | 'xai'
  | 'openai'
  | 'alibaba'
  | 'fishaudio'
  | 'gemini';

const VOICE_SUGGESTIONS_KINDS: readonly VoiceSuggestionsKind[] = [
  'elevenlabs',
  'groq',
  'xai',
  'openai',
  'alibaba',
  'fishaudio',
  'gemini',
];

export function isVoiceSuggestionsKind(x: unknown): x is VoiceSuggestionsKind {
  return typeof x === 'string' && (VOICE_SUGGESTIONS_KINDS as readonly string[]).includes(x);
}

// У OpenAI и Groq список голосов статический. У ElevenLabs сверяем voice_id
// с библиотекой аккаунта. Проверить замену премейдов к 31.12.2026, включая
// предложения мастера настройки. Для новых голосов проверить добавление в аккаунт.
const VOICE_PRESETS: Record<VoiceSuggestionsKind, VoiceOption[]> = {
  elevenlabs: [
    { value: 'cgSgspJ2msm6clMCkdW9', label: 'Jessica - Playful, Bright, Warm' },
    { value: 'FGY2WhTYpPnrIDTdsKH5', label: 'Laura - Enthusiast, Quirky Attitude' },
    { value: 'hpp4J3VqNfWAUOO0d1Us', label: 'Bella - Professional, Bright, Warm' },
    { value: 'pFZP5JQG7iQjIQuC4Bku', label: 'Lily - Velvety Actress' },
  ],
  groq: [{ value: 'troy' }, { value: 'hannah' }, { value: 'austin' }],
  xai: [{ value: 'eve' }, { value: 'ara' }, { value: 'leo' }, { value: 'rex' }, { value: 'sal' }],
  openai: [
    { value: 'alloy' },
    { value: 'ash' },
    { value: 'ballad' },
    { value: 'coral' },
    { value: 'echo' },
    { value: 'fable' },
    { value: 'onyx' },
    { value: 'nova' },
    { value: 'sage' },
    { value: 'shimmer' },
    { value: 'verse' },
  ],
  // Фиксированные голоса для qwen3-tts-flash.
  alibaba: [
    { value: 'Cherry', label: 'Cherry - Sunny, friendly young woman' },
    { value: 'Serena', label: 'Serena - Gentle young woman' },
    { value: 'Bella', label: 'Bella - Playful, bubbly young woman' },
    { value: 'Chelsie', label: 'Chelsie - Anime-style virtual girl' },
    { value: 'Ethan', label: 'Ethan - Sunny, warm male voice' },
    { value: 'Neil', label: 'Neil - Male voice' },
  ],
  // У Fish Audio подсказки зависят от библиотеки конкретного аккаунта.
  fishaudio: [],
  // Остальные голоса Gemini доступны в группе All voices.
  gemini: [
    { value: 'Kore', label: 'Kore - Firm, direct female voice' },
    { value: 'Aoede', label: 'Aoede - Breezy, light female voice' },
    { value: 'Leda', label: 'Leda - Youthful, vibrant female voice' },
    { value: 'Zephyr', label: 'Zephyr - Bright, positive female voice' },
  ],
};

// Классические голоса Gemini поддерживают разные языки. У библиотечных
// голосов язык может быть фиксированным.
const GEMINI_MORE_VOICES: VoiceOption[] = [
  { value: 'Achernar', label: 'Achernar - Soft, calm female voice' },
  { value: 'Achird', label: 'Achird - Friendly, warm male voice' },
  { value: 'Algenib', label: 'Algenib - Gravelly, grounded male voice' },
  { value: 'Algieba', label: 'Algieba - Smooth, relaxed male voice' },
  { value: 'Alnilam', label: 'Alnilam - Firm, commanding male voice' },
  { value: 'Autonoe', label: 'Autonoe - Bright, enthusiastic female voice' },
  { value: 'Callirrhoe', label: 'Callirrhoe - Easy-going, casual female voice' },
  { value: 'Charon', label: 'Charon - Informative, steady male voice' },
  { value: 'Despina', label: 'Despina - Smooth, mellow female voice' },
  { value: 'Enceladus', label: 'Enceladus - Breathy, soft-spoken male voice' },
  { value: 'Erinome', label: 'Erinome - Clear, articulate female voice' },
  { value: 'Fenrir', label: 'Fenrir - Excitable, high-energy male voice' },
  { value: 'Gacrux', label: 'Gacrux - Mature, authoritative female voice' },
  { value: 'Iapetus', label: 'Iapetus - Clear, crisp male voice' },
  { value: 'Laomedeia', label: 'Laomedeia - Upbeat, energetic female voice' },
  { value: 'Orus', label: 'Orus - Firm, serious male voice' },
  { value: 'Puck', label: 'Puck - Upbeat, cheerful male voice' },
  { value: 'Pulcherrima', label: 'Pulcherrima - Forward, confident neutral voice' },
  { value: 'Rasalgethi', label: 'Rasalgethi - Informative, measured male voice' },
  { value: 'Sadachbia', label: 'Sadachbia - Lively, animated male voice' },
  { value: 'Sadaltager', label: 'Sadaltager - Knowledgeable, steady male voice' },
  { value: 'Schedar', label: 'Schedar - Even, balanced male voice' },
  { value: 'Sulafat', label: 'Sulafat - Warm, inviting female voice' },
  { value: 'Umbriel', label: 'Umbriel - Easy-going, laid-back male voice' },
  { value: 'Vindemiatrix', label: 'Vindemiatrix - Gentle, calming female voice' },
  { value: 'Zubenelgenubi', label: 'Zubenelgenubi - Casual, conversational male voice' },
];

// Голоса xAI TTS: GET /v1/tts/voices (по ключу), ответ {voices: [{voice_id, name,…}]}.
let xaiVoicesCache: { ts: number; voices: VoiceOption[] } | null = null;
let xaiVoicesInFlight: Promise<VoiceOption[]> | null = null;

async function fetchXaiVoices(apiKey: string): Promise<VoiceOption[]> {
  if (xaiVoicesCache && Date.now() - xaiVoicesCache.ts < CACHE_TTL_MS) return xaiVoicesCache.voices;
  if (xaiVoicesInFlight) return xaiVoicesInFlight;
  xaiVoicesInFlight = (async () => {
    const res = await net.fetch(`${XAI_BASE_URL}/tts/voices`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) throw new Error(`xAI voices: HTTP ${res.status}`);
    const json = (await res.json()) as { voices?: unknown };
    const voices = parseVoiceList(json.voices, 'voice_id', 'name');
    xaiVoicesCache = { ts: Date.now(), voices };
    return voices;
  })().finally(() => {
    xaiVoicesInFlight = null;
  });
  return xaiVoicesInFlight;
}

// Нативный каталог Gemini позволяет проверить supportedGenerationMethods.
// Одного generateContent недостаточно. Его поддерживают и модели для видео,
// изображений и звука. Отдельно исключаем deep-research из чата, поскольку
// он требует Interactions API. Для chat/completions убираем префикс models/.
// Из того же ответа берём модели TTS без preview. Старые preview не принимают
// audio/l16, который запрашивает наш адаптер. При отказе каталога остаются пресеты.
const GEMINI_NON_CHAT_ID_RE = /-image|nano-banana|-tts|lyria|deep-research/i;
const GEMINI_TTS_ID_RE = /-tts$/i;

interface GeminiCatalog {
  llm: string[];
  tts: string[];
}

let geminiCache: { ts: number; catalog: GeminiCatalog } | null = null;
let geminiInFlight: Promise<GeminiCatalog> | null = null;

async function fetchGeminiModels(apiKey: string): Promise<GeminiCatalog> {
  if (geminiCache && Date.now() - geminiCache.ts < CACHE_TTL_MS) return geminiCache.catalog;
  if (geminiInFlight) return geminiInFlight;
  geminiInFlight = (async () => {
    const res = await net.fetch(`${GEMINI_NATIVE_BASE_URL}/models?pageSize=1000`, {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!res.ok) throw new Error(`Gemini models: HTTP ${res.status}`);
    const json = (await res.json()) as { models?: unknown };
    const llm = new Set<string>();
    const tts = new Set<string>();
    for (const x of Array.isArray(json.models) ? json.models : []) {
      if (!x || typeof x !== 'object') continue;
      const m = x as Record<string, unknown>;
      if (typeof m.name !== 'string') continue;
      const methods = asStringArray(m.supportedGenerationMethods);
      // Генерирующая модель: умеет generateContent, НЕ эмбеддинг и НЕ live-модель
      // (bidiGenerateContent — WS-реалтайм, не наш wire).
      if (!methods.includes('generateContent')) continue;
      if (methods.includes('embedContent') || methods.includes('bidiGenerateContent')) continue;
      const id = m.name.replace(/^models\//, '');
      if (GEMINI_TTS_ID_RE.test(id) && !/preview/i.test(id)) tts.add(id);
      if (GEMINI_NON_CHAT_ID_RE.test(id)) continue;
      llm.add(id);
    }
    const byName = (a: string, b: string): number => a.localeCompare(b);
    const catalog = { llm: [...llm].sort(byName), tts: [...tts].sort(byName) };
    geminiCache = { ts: Date.now(), catalog };
    return catalog;
  })().finally(() => {
    geminiInFlight = null;
  });
  return geminiInFlight;
}

// Голоса Fish Audio: GET /model (⚠️ БЕЗ /v1 — единственный такой эндпоинт их
// API), Bearer-ключ обязателен, ответ {total, items: [{_id, title, type,…}]}.
// Два запроса: self=true — голоса аккаунта (склонированные; идут в группу
// Suggested) и публичный топ по популярности (sort_by=task_count; группа All
// voices). Фильтр type === 'tts' — каталог мешает svc-модели (voice conversion).
// id — непрозрачные хэши, имена рисует renderOption (как ElevenLabs).
interface FishAudioVoices {
  self: VoiceOption[];
  popular: VoiceOption[];
}

const FISHAUDIO_VOICES_PAGE_SIZE = 100;

// Кэш — голоса КОНКРЕТНОГО аккаунта, поэтому привязан к ключу: другой ключ (другой
// профиль или замена ключа) не должен видеть чужие голоса из кэша.
let fishVoicesCache: { ts: number; key: string; voices: FishAudioVoices } | null = null;
let fishVoicesInFlight: Promise<FishAudioVoices> | null = null;

async function fetchFishAudioVoices(apiKey: string): Promise<FishAudioVoices> {
  if (
    fishVoicesCache &&
    fishVoicesCache.key === apiKey &&
    Date.now() - fishVoicesCache.ts < CACHE_TTL_MS
  ) {
    return fishVoicesCache.voices;
  }
  if (fishVoicesInFlight) return fishVoicesInFlight;
  fishVoicesInFlight = (async () => {
    const fetchPage = async (params: string): Promise<VoiceOption[]> => {
      const res = await net.fetch(`${FISHAUDIO_BASE_URL}/model?${params}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) throw new Error(`Fish Audio voices: HTTP ${res.status}`);
      const json = (await res.json()) as { items?: unknown };
      const ttsOnly = (Array.isArray(json.items) ? json.items : []).filter(
        (x) => !!x && typeof x === 'object' && (x as Record<string, unknown>).type === 'tts',
      );
      return parseVoiceList(ttsOnly, '_id', 'title');
    };
    const [self, popular] = await Promise.all([
      fetchPage(`self=true&page_size=${FISHAUDIO_VOICES_PAGE_SIZE}`),
      fetchPage(`page_size=${FISHAUDIO_VOICES_PAGE_SIZE}&sort_by=task_count`),
    ]);
    const voices = { self, popular };
    fishVoicesCache = { ts: Date.now(), key: apiKey, voices };
    return voices;
  })().finally(() => {
    fishVoicesInFlight = null;
  });
  return fishVoicesInFlight;
}

// Голоса ElevenLabs: GET /v1/voices (заголовок xi-api-key) — библиотека голосов
// АККАУНТА (premade + добавленные/склонированные), ответ {voices: [{voice_id,
// name,…}]}. Именно поэтому статических пресетов у EL нет — набор у каждого свой.
// Как у Fish Audio: библиотека аккаунта, кэш привязан к ключу.
let elVoicesCache: { ts: number; key: string; voices: VoiceOption[] } | null = null;
let elVoicesInFlight: Promise<VoiceOption[]> | null = null;

async function fetchElevenLabsVoices(apiKey: string): Promise<VoiceOption[]> {
  if (
    elVoicesCache &&
    elVoicesCache.key === apiKey &&
    Date.now() - elVoicesCache.ts < CACHE_TTL_MS
  ) {
    return elVoicesCache.voices;
  }
  if (elVoicesInFlight) return elVoicesInFlight;
  elVoicesInFlight = (async () => {
    const res = await net.fetch(`${ELEVENLABS_BASE_URL}/v1/voices`, {
      headers: { 'xi-api-key': apiKey },
    });
    if (!res.ok) throw new Error(`ElevenLabs voices: HTTP ${res.status}`);
    const json = (await res.json()) as { voices?: unknown };
    const voices = parseVoiceList(json.voices, 'voice_id', 'name');
    elVoicesCache = { ts: Date.now(), key: apiKey, voices };
    return voices;
  })().finally(() => {
    elVoicesInFlight = null;
  });
  return elVoicesInFlight;
}

// Общий парсер списка голосов: массив объектов → VoiceOption[] с дедупом по id
// и сортировкой по label/id. label кладём только если отличается от value.
function parseVoiceList(list: unknown, idField: string, nameField: string): VoiceOption[] {
  const seen = new Set<string>();
  const voices: VoiceOption[] = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x !== 'object') continue;
    const item = x as Record<string, unknown>;
    const id = item[idField];
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    const name = item[nameField];
    voices.push(
      typeof name === 'string' && name && name !== id ? { value: id, label: name } : { value: id },
    );
  }
  return voices.sort((a, b) => (a.label ?? a.value).localeCompare(b.label ?? b.value));
}

/**
 * Подсказки голосов TTS для поля Voice: статические пресеты + живой каталог
 * (ElevenLabs, xAI и Fish Audio — по ключу; OpenAI/Groq — только пресеты,
 * эндпоинта нет; Gemini — обе группы статикой). Особенность Fish Audio: обе группы живые — Suggested =
 * голоса аккаунта (self=true), All voices = публичный топ маркетплейса.
 * Сетевые ошибки глотаются — пресеты возвращаются всегда (Autocomplete
 * деградирует до обычного инпута).
 */
export async function listVoiceSuggestions(
  kind: VoiceSuggestionsKind,
  apiKey?: string,
): Promise<VoiceSuggestions> {
  let suggested = VOICE_PRESETS[kind];
  let all: VoiceOption[] = [];
  try {
    if (kind === 'elevenlabs' && apiKey?.trim()) {
      all = await fetchElevenLabsVoices(apiKey.trim());
    } else if (kind === 'xai' && apiKey?.trim()) {
      all = await fetchXaiVoices(apiKey.trim());
    } else if (kind === 'fishaudio' && apiKey?.trim()) {
      const voices = await fetchFishAudioVoices(apiKey.trim());
      suggested = voices.self;
      all = voices.popular;
    } else if (kind === 'gemini') {
      // Статический список (см. GEMINI_MORE_VOICES) — ключ не нужен.
      all = GEMINI_MORE_VOICES;
    }
  } catch (e) {
    console.warn(`[modules] voice catalog fetch failed (${kind}):`, e);
  }
  // Дедуп между группами (Suggested/All voices) — требование Mantine Autocomplete.
  const seen = new Set(suggested.map((v) => v.value));
  return { suggested, all: all.filter((v) => !seen.has(v.value)) };
}

// Каталог OpenRouter → модели, пригодные для модуля (по модальностям), алфавитом.
// STT/TTS — по dedicated-модальностям transcription/speech (см. шапку), НЕ по
// audio: audio-in чат-модели (gemini и т.п.) — не то, что ждёт наш wire-формат.
function filterOpenRouterByModule(models: OpenRouterModel[], module: ModuleId): string[] {
  const fits = (m: OpenRouterModel): boolean => {
    if (module === 'llm') return m.input.includes('text') && m.output.includes('text');
    if (module === 'stt') return m.output.includes('transcription');
    return m.output.includes('speech'); // tts
  };
  return models
    .filter(fits)
    .map((m) => m.id)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Объединяем пресеты с каталогом провайдера. Требование ключа зависит
 * от провайдера и модуля. Для OpenCode extra задаёт план (по умолчанию go),
 * для ollama-lmstudio — адрес локального сервера. Если каталог недоступен,
 * оставляем встроенные подсказки.
 */
export async function listModelSuggestions(
  module: ModuleId,
  kind: SuggestionsKind,
  apiKey?: string,
  extra?: string,
): Promise<ModelSuggestions> {
  // Пресеты: у OpenCode они зависят от плана (extra), у остальных — статичны.
  const plan = kind === 'opencode' && isOpenCodePlan(extra) ? extra : 'go';
  let suggested =
    kind === 'opencode' && module === 'llm' && plan === 'zen'
      ? OPENCODE_ZEN_LLM_PRESETS
      : PRESETS[kind][module];

  let all: string[] = [];
  try {
    if (kind === 'openrouter') {
      all = filterOpenRouterByModule(await fetchOpenRouterCatalog(), module);
    } else if (kind === 'elevenlabs') {
      // живой каталог есть только у TTS (см. шапку)
      if (module === 'tts') all = await fetchElevenLabsTTSModels(apiKey);
    } else if (kind === 'groq') {
      // Только LLM (STT/TTS — одни пресеты, см. шапку) и только с ключом.
      if (module === 'llm' && apiKey?.trim()) {
        const ids = await fetchOpenAIModelIds(
          `${GROQ_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
        );
        all = ids.filter((id) => !GROQ_AUDIO_ID_RE.test(id));
      }
    } else if (kind === 'ollama-cloud') {
      if (module === 'llm') {
        all = await fetchOpenAIModelIds(`${OLLAMA_CLOUD_BASE_URL}/models`, undefined, CACHE_TTL_MS);
      }
    } else if (kind === 'opencode') {
      if (module === 'llm') {
        all = await fetchOpenAIModelIds(
          `${OPENCODE_BASE_URLS[plan]}/models`,
          undefined,
          CACHE_TTL_MS,
        );
      }
    } else if (kind === 'ollama-lmstudio') {
      // Живой список — только когда форма сообщила baseURL (extra).
      const baseURL = extra?.trim().replace(/\/+$/, '');
      if (module === 'llm' && baseURL && /^https?:\/\//i.test(baseURL)) {
        all = await fetchOpenAIModelIds(`${baseURL}/models`, undefined, LOCAL_CACHE_TTL_MS);
      }
    } else if (kind === 'mistral') {
      // /v1/models требует ключ. LLM — живой список минус не-чатовые id;
      // STT (Voxtral) — только пресеты (как Groq: разметки модальностей нет).
      if (module === 'llm' && apiKey?.trim()) {
        const ids = await fetchOpenAIModelIds(
          `${MISTRAL_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
        );
        all = ids.filter((id) => !MISTRAL_NON_CHAT_ID_RE.test(id));
      }
    } else if (kind === 'deepseek') {
      // /models требует ключ; каталог крошечный (chat/reasoner).
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(`${DEEPSEEK_BASE_URL}/models`, apiKey.trim(), CACHE_TTL_MS);
      }
    } else if (kind === 'zai') {
      // Для запроса /api/paas/v4/models нужен ключ.
      // ⚠️ Каталог НЕПОЛОН (flash-модели не листятся) — kind в INTERSECTION_OPT_OUT.
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(`${ZAI_BASE_URL}/models`, apiKey.trim(), CACHE_TTL_MS);
      }
    } else if (kind === 'cerebras') {
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(`${CEREBRAS_BASE_URL}/models`, apiKey.trim(), CACHE_TTL_MS);
      }
    } else if (kind === 'nvidia') {
      // Каталог NVIDIA ПУБЛИЧНЫЙ (без ключа) — фильтруем не-чатовые модели.
      if (module === 'llm') {
        const ids = await fetchOpenAIModelIds(`${NVIDIA_BASE_URL}/models`, undefined, CACHE_TTL_MS);
        all = ids.filter((id) => !NVIDIA_NON_CHAT_ID_RE.test(id));
      }
    } else if (kind === 'together') {
      // Для Together выбираем chat для LLM и transcribe для STT.
      if ((module === 'llm' || module === 'stt') && apiKey?.trim()) {
        const wantType = module === 'llm' ? 'chat' : 'transcribe';
        all = await fetchOpenAIModelIds(
          `${TOGETHER_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
          {
            itemFilter: (m) => m.type === wantType,
            cacheTag: wantType,
          },
        );
      }
    } else if (kind === 'fireworks') {
      // Каталог Fireworks размечен честными флагами (supports_chat/
      // supports_image_input/supports_tools) — фильтруем по supports_chat,
      // а не эвристикой (flux и прочие не-чаты отпадают сами).
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(
          `${FIREWORKS_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
          {
            itemFilter: (m) => m.supports_chat === true,
            cacheTag: 'chat',
          },
        );
      }
    } else if (kind === 'moonshot') {
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(`${MOONSHOT_BASE_URL}/models`, apiKey.trim(), CACHE_TTL_MS);
      }
    } else if (kind === 'minimax') {
      if (module === 'llm' && apiKey?.trim()) {
        all = await fetchOpenAIModelIds(`${MINIMAX_BASE_URL}/models`, apiKey.trim(), CACHE_TTL_MS);
      }
    } else if (kind === 'alibaba') {
      // /models требует ключ, форма стандартная OpenAI; каталог СМЕШАННЫЙ (все
      // модальности вперемешку) — один фетч, срез эвристикой по id на модуль:
      // LLM — минус не-чатовые (ALIBABA_NON_CHAT_ID_RE), STT — asr-семейство
      // (минус realtime/filetrans — другие wire), TTS — tts-семейство (минус
      // realtime и vc/vd: клонирование/дизайн голоса требуют референс-аудио).
      if (apiKey?.trim()) {
        const ids = await fetchOpenAIModelIds(
          `${ALIBABA_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
        );
        if (module === 'stt') {
          all = ids.filter((id) => /asr/i.test(id) && !/realtime|filetrans/i.test(id));
        } else if (module === 'tts') {
          all = ids.filter((id) => /tts/i.test(id) && !/realtime|-vc|-vd/i.test(id));
        } else {
          all = ids.filter((id) => !ALIBABA_NON_CHAT_ID_RE.test(id));
        }
      }
    } else if (kind === 'deepgram') {
      // Публичный каталог, уже разбит на stt/tts (LLM у kind нет).
      if (module !== 'llm') {
        const catalog = await fetchDeepgramCatalog();
        all = module === 'stt' ? catalog.stt : catalog.tts;
      }
    } else if (kind === 'xai') {
      if (module === 'llm' && apiKey?.trim()) {
        // /v1/language-models — только chat/vision-модели (аудио в каталогах xAI
        // нет вовсе), обёртка {models} — generic-фетчер её понимает. STT/TTS —
        // model-less (голоса TTS идут трубой listVoiceSuggestions).
        all = await fetchOpenAIModelIds(
          `${XAI_BASE_URL}/language-models`,
          apiKey.trim(),
          CACHE_TTL_MS,
        );
      }
    } else if (kind === 'openai') {
      if (apiKey?.trim()) {
        const ids = await fetchOpenAIModelIds(
          `${OPENAI_API_BASE_URL}/models`,
          apiKey.trim(),
          CACHE_TTL_MS,
        );
        if (module === 'stt') {
          all = ids.filter((id) => OPENAI_STT_ID_RE.test(id) && !OPENAI_REALTIME_ID_RE.test(id));
        } else if (module === 'tts') {
          all = ids.filter((id) => OPENAI_TTS_ID_RE.test(id));
        } else {
          all = ids.filter((id) => !OPENAI_NON_CHAT_ID_RE.test(id));
        }
      }
    } else if (kind === 'gemini') {
      // Нативный каталог с честным фильтром generateContent (свой фетчер, срезы
      // llm/tts; STT у kind нет — gemini-3.5-transcribe не подключён).
      if (module !== 'stt' && apiKey?.trim()) {
        const catalog = await fetchGeminiModels(apiKey.trim());
        all = module === 'tts' ? catalog.tts : catalog.llm;
      }
    }
  } catch (e) {
    console.warn(`[modules] model catalog fetch failed (${kind}/${module}):`, e);
  }
  // Сверяем пресеты с непустым каталогом провайдера. При ошибке загрузки
  // сохраняем все подсказки. Для неполных каталогов отключаем фильтрацию
  // по kind или по паре kind:module (например, alibaba:stt).
  if (
    all.length > 0 &&
    !INTERSECTION_OPT_OUT.has(kind) &&
    !INTERSECTION_OPT_OUT.has(`${kind}:${module}`)
  ) {
    const live = new Set(all);
    suggested = suggested.filter((id) => live.has(id));
  }

  // Mantine Autocomplete требует уникальных значений — и между группами
  // (Suggested/All models), и внутри группы (дубли провайдера, см. фетчер).
  // Финальный дедуп здесь страхует ВСЕ источники каталога, не только generic.
  const seen = new Set(suggested);
  const uniqueAll: string[] = [];
  for (const id of all) {
    if (seen.has(id)) continue;
    seen.add(id);
    uniqueAll.push(id);
  }
  return { suggested, all: uniqueAll };
}
