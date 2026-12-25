// ============================================
// MODULES — типы конфигурации AI-провайдеров
// ============================================
// Раздел Modules конфигурирует провайдеров для трёх ключевых модулей пайплайна
// агента: STT (слух), LLM (мозг), TTS (голос). VAD локальный и сюда не входит.
//
// Конфиг провайдера — дискриминированный юнион по `kind` (способ подключения):
// поля авторизации/URL зависят от kind, а доп-поля (язык/голос/формат) — от
// модуля. Каждый провайдер принадлежит ровно одному модулю (лежит в
// modules[module].providers), поэтому `module` хранится на нём для надёжной
// валидации и резолва в адаптерах (renderer берёт активный конфиг по IPC).
//
// Источник истины — electron-store (plaintext, ключи API живут тут, а НЕ в
// бандле renderer). См. src/main/modules/index.ts и domain IPC `modules:`.

/** Три конфигурируемых модуля пайплайна (VAD локальный — не входит). */
export type ModuleId = 'stt' | 'llm' | 'tts';

/**
 * Способ подключения провайдера. Правило: каждому провайдеру — свой
 * явный kind (адаптер + форма), даже если он дублирует OpenAI-совместимый путь;
 * generic-kind'ы (`openai-compatible`, `local`) остаются escape-hatch. Поддерживаем:
 * - `openai-compatible` — generic OpenAI-совместимый эндпоинт (baseURL + ключ);
 * - `openrouter` — OpenRouter (baseURL фиксирован, нужен только ключ);
 * - `local` — локальный сервер (baseURL, ключ опционален);
 * - `elevenlabs` — ElevenLabs (НЕ OpenAI-совместим). Обращение нативное через
 *   `net.fetch` (без SDK, как и остальные). Доступен для TTS (синтез,
 *   `ai/tts/elevenlabs.ts`) и STT (Scribe, ветка в `ai/stt.ts`); фильтр kind по
 *   модулю — в renderer (под LLM не предлагается);
 * - `groq` — Groq (console.groq.com), OpenAI-совместимый, baseURL фиксирован.
 *   Все три модуля: LLM (chat/completions), STT (whisper, multipart), TTS
 *   (/audio/speech — Groq отдаёт ТОЛЬКО wav, format форсится при нормализации);
 * - `ollama-cloud` — Ollama Cloud (ollama.com, hosted): OpenAI-совместимый
 *   эндпоинт, Bearer-ключ, только LLM. Локальная установка не нужна;
 * - `opencode` — OpenCode (opencode.ai): шлюз, только LLM. Один kind на оба плана
 *   (`plan`): Go (подписка) и Zen (pay-per-request) — у планов разные baseURL и
 *   разные каталоги моделей. Протокол запроса — по модели (openCodeProtocol):
 *   большинство — OpenAI-совместимый /chat/completions, Gemini/Claude/GPT/Grok — родные;
 * - `ollama-lmstudio` — локальные Ollama / LM Studio одним kind (оба поднимают
 *   OpenAI-совместимый сервер; разница только в порте — baseURL вводится). Только
 *   LLM. Generic `local` при этом остаётся для прочих локальных серверов;
 * - `mistral` — Mistral La Plateforme: OpenAI-совместимый, baseURL фиксирован.
 *   LLM (chat/completions) + STT (Voxtral, стандартный multipart);
 * - `deepseek` — DeepSeek: OpenAI-совместимый, baseURL фиксирован, только LLM;
 * - `zai` — Z.AI (модели GLM): OpenAI-совместимый chat/completions, baseURL
 *   фиксирован, только LLM;
 * - `cerebras` / `nvidia` / `together` / `fireworks` / `moonshot` / `minimax` —
 *   все OpenAI-совместимые, для подключения нужен только ключ
 *   (baseURL фиксированы). Все — LLM; Together дополнительно STT (whisper/
 *   parakeet, стандартный multipart /audio/transcriptions — проверено 415 на
 *   не-multipart). NVIDIA — LLM-only осознанно (их Riva STT/TTS живёт на другом
 *   API — NVCF/gRPC, /v1/audio/* на integrate-домене нет);
 * - `deepgram` — Deepgram использует отдельные форматы распознавания и синтеза.
 *   STT `POST /v1/listen` (тело — СЫРЫЕ байты аудио, НЕ multipart; Content-Type =
 *   mime; model/language в query) + TTS `POST /v1/speak` (JSON `{text}`, модель и
 *   аудио-параметры в query). Заголовок `Authorization: Token <key>` (не Bearer).
 *   Особенности TTS: модель = голос (aura-2-*, отдельного voice-параметра нет) и
 *   отдаём linear16/container=none/24000 — `format` форсится в 'pcm';
 * - `xai` — xAI (Grok): LLM OpenAI-совместимый (chat/completions, Bearer); STT
 *   `POST /v1/stt` (multipart; ⚠️ эндпоинт MODEL-LESS — параметра model нет, поле
 *   file обязано идти ПОСЛЕДНИМ) и TTS `POST /v1/tts` (JSON `{text, voice_id,
 *   language, output_format:{codec,sample_rate}}`). В STT и TTS поле model пустое.
 * - `openai` — OpenAI: эталонный OpenAI wire (LLM + STT + TTS), baseURL фиксирован;
 * - `gemini` — Google Gemini (AI Studio; LLM + TTS): LLM — OpenAI-прослойка
 *   `/v1beta/openai`. Для синтеза gemini-3.8-flash[-lite]-tts используется
 *   нативный Interactions API `/v1beta/interactions` с SSE-стримом base64 PCM
 *   24 кГц (OpenAI-прослойка аудио не умеет — /audio/speech 404; `format`
 *   форсится в 'pcm', голос — поле voice). STT (gemini-3.5-transcribe) не
 *   подключён. Каталог запрашиваем через /v1beta/models. Региональное
 *   ограничение может вернуть 400 FAILED_PRECONDITION даже для каталога.
 * - `alibaba` — Alibaba Cloud Model Studio / DashScope international (Qwen;
 *   LLM + STT + TTS): LLM OpenAI-совместимый, baseURL фиксирован (Сингапур).
 *   Кабинетов ДВА (alibabacloud.com Model Studio и qwencloud.com) — API-плоскость
 *   одна, ключи взаимозаменяемы. Домены рабочих пространств
 *   `ws-*.maas.aliyuncs.com` равнозначны классическому dashscope-intl. ⚠️
 *   Thinking-модели (qwen3.5+-flash и пр.) по умолчанию «думают» (TTFC 9–45 с) —
 *   адаптер LLM шлёт `enable_thinking:false` (см. agent/loop.ts); параметр
 *   принимает вся платформа, вкл. сторонние модели (glm/deepseek — проверено).
 *   STT (qwen3-asr-flash) — НЕ /audio/transcriptions, а тот же compatible-mode
 *   chat/completions с `input_audio`, аудио строго data-URL'ом (сырая
 *   OpenAI-форма {data,format} приводит к 400). TTS (qwen3-tts-*) использует
 *   нативный DashScope-эндпоинт multimodal-generation с SSE-стримом base64
 *   PCM s16le 24 кГц (`format` форсится в 'pcm', голос —
 *   поле voice, список фиксированный документированный). Материковый Китай
 *   (dashscope.aliyuncs.com) — отдельные аккаунты/ключи, не поддерживаем;
 * - `fishaudio` — Fish Audio использует собственные форматы. TTS `POST /v1/tts` —
 *   JSON-тело, бэкенд-модель ЗАГОЛОВКОМ `model` (s2.1-pro-free/s2.1-pro/
 *   s2-pro/s1 — живого каталога нет, статические пресеты), голос — поле
 *   `reference_id` (id из маркетплейса голосов), отдаём pcm/24000 (`format`
 *   форсится), ответ — chunked-стрим. STT `POST /v1/asr` — multipart (поле
 *   `audio` + опц. `language`, пусто = автодетект), эндпоинт MODEL-LESS (поля
 *   Model в форме нет, как у xAI STT). Каталог голосов — `GET /model` (БЕЗ
 *   /v1!) по ключу: self=true — свои, sort_by=task_count — публичный топ.
 */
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

/**
 * Формат TTS-аудио — строго из поддерживаемых audio-bus веток воспроизведения:
 * pcm — сырые сэмплы, mp3/wav — декод через decodeAudioData (wav появился ради
 * Groq, где /audio/speech отдаёт только wav).
 */
export type TTSFormat = 'pcm' | 'mp3' | 'wav';

/** План OpenCode: Go (подписка) или Zen (pay-per-request). Разные baseURL/каталоги. */
export type OpenCodePlan = 'go' | 'zen';

/** Фиксированный baseURL OpenRouter — для kind `openrouter` URL не вводится. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** Фиксированный baseURL ElevenLabs — для kind `elevenlabs` URL не вводится. */
export const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io';

/** Фиксированный baseURL Groq — OpenAI-совместимый префикс их API. */
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/** Фиксированный baseURL Ollama Cloud (hosted; локальная установка не нужна). */
export const OLLAMA_CLOUD_BASE_URL = 'https://ollama.com/v1';

/**
 * Для планов OpenCode Go и Zen используем разные каталоги и адреса inference.
 * На прежних путях zen запросы по протоколу Google возвращали 404,
 * хотя /chat/completions и /models продолжали работать.
 */
export const OPENCODE_BASE_URLS: Record<OpenCodePlan, string> = {
  go: 'https://opencode.ai/inference/go/v1',
  zen: 'https://opencode.ai/inference/v1',
};

/** Фиксированный baseURL Mistral La Plateforme. */
export const MISTRAL_BASE_URL = 'https://api.mistral.ai/v1';

/** Фиксированный baseURL DeepSeek (без /v1 — /chat/completions живёт на корне). */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

/** Фиксированный baseURL Z.AI (GLM). */
export const ZAI_BASE_URL = 'https://api.z.ai/api/paas/v4';

/** Фиксированный baseURL Cerebras. */
export const CEREBRAS_BASE_URL = 'https://api.cerebras.ai/v1';

/** Фиксированный baseURL NVIDIA (каталог NIM на build.nvidia.com). */
export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

/** Фиксированный baseURL Together AI. */
export const TOGETHER_BASE_URL = 'https://api.together.xyz/v1';

/** Фиксированный baseURL Fireworks AI (внимание: путь с /inference/). */
export const FIREWORKS_BASE_URL = 'https://api.fireworks.ai/inference/v1';

/** Фиксированный baseURL Moonshot (Kimi) — международная платформа, НЕ .cn. */
export const MOONSHOT_BASE_URL = 'https://api.moonshot.ai/v1';

/** Фиксированный baseURL MiniMax — международная платформа. */
export const MINIMAX_BASE_URL = 'https://api.minimax.io/v1';

/** Фиксированный baseURL Deepgram (без /v1 — эндпоинты /v1/listen и /v1/speak). */
export const DEEPGRAM_BASE_URL = 'https://api.deepgram.com';

/** Фиксированный baseURL xAI: LLM — OpenAI-путь, STT/TTS — /stt и /tts от него же. */
export const XAI_BASE_URL = 'https://api.x.ai/v1';

/** Фиксированный baseURL OpenAI. Имя с API_ — kind называется 'openai', не путать с generic. */
export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';

/** Фиксированный baseURL Gemini — OpenAI-прослойка AI Studio (LLM-вызовы). */
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

/**
 * Нативный корень Gemini API (заголовок x-goog-api-key): каталог /v1beta/models
 * и TTS через Interactions API /v1beta/interactions.
 */
export const GEMINI_NATIVE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Фиксированный baseURL Alibaba Cloud Model Studio (DashScope international, Сингапур). */
export const ALIBABA_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

/** Нативный корень DashScope intl — для TTS (multimodal-generation; у OpenAI-прослойки синтеза нет). */
export const ALIBABA_NATIVE_BASE_URL = 'https://dashscope-intl.aliyuncs.com/api/v1';

/** Фиксированный baseURL Fish Audio (эндпоинты /v1/tts и /v1/asr; каталог голосов — /model БЕЗ /v1). */
export const FISHAUDIO_BASE_URL = 'https://api.fish.audio';

// Общие поля любого провайдера. `module` проставляет main по каналу IPC (не
// доверяем значению из renderer). Доп-поля модуля (language/voice/format)
// опциональны на базе — присутствуют в зависимости от модуля.
interface BaseProvider {
  id: string;
  module: ModuleId;
  /** Пользовательская подпись карточки (обязательна для всех). */
  name: string;
  /** Имя модели у провайдера (свободный текст). */
  model: string;
  /** STT: подсказка языка (опц.; без неё — автоопределение). */
  language?: string;
  /** TTS: голос провайдера. */
  voice?: string;
  /** TTS: формат аудио (как декодировать в audio-bus). */
  format?: TTSFormat;
  /**
   * LLM: провайдер/модель поддерживает function-calling (инструменты). Если флаг
   * не выставлен — считаем поддерживаемым (default-on: современные модели умеют);
   * снимается явным `false`, тогда агентский цикл деградирует в обычный ответ.
   */
  supportsTools?: boolean;
  /** Поддержка изображений во вложениях и результатах инструментов. */
  supportsVision?: boolean;
}

/** OpenAI-совместимый: свой baseURL + обязательный ключ. */
export interface OpenAICompatibleProvider extends BaseProvider {
  kind: 'openai-compatible';
  baseURL: string;
  apiKey: string;
}

/** OpenRouter: baseURL фиксирован (OPENROUTER_BASE_URL), нужен только ключ. */
export interface OpenRouterProvider extends BaseProvider {
  kind: 'openrouter';
  apiKey: string;
}

/** Локальный сервер: свой baseURL, ключ опционален. */
export interface LocalProvider extends BaseProvider {
  kind: 'local';
  baseURL: string;
  apiKey?: string;
}

/**
 * ElevenLabs (TTS и STT): нужен только ключ (`xi-api-key`), baseURL фиксирован
 * (ELEVENLABS_BASE_URL). Базовые поля переиспользуются по модулю: TTS — `model` =
 * `model_id`, `voice` = `voice_id`, `format` (pcm/mp3); STT — `model` = `model_id`
 * (Scribe, напр. scribe_v1), `language` = `language_code` (опц.). Транспорт нативный
 * (`net.fetch`): TTS — HTTP-стрим per-предложение, STT — one-shot multipart.
 */
export interface ElevenLabsProvider extends BaseProvider {
  kind: 'elevenlabs';
  apiKey: string;
}

/**
 * Groq (LLM + STT + TTS): нужен только ключ, baseURL фиксирован (GROQ_BASE_URL).
 * Wire везде OpenAI-совместимый: LLM — chat/completions, STT — multipart
 * /audio/transcriptions (whisper), TTS — /audio/speech. Особенность TTS: Groq
 * поддерживает только `response_format: wav`, поэтому формат
 * форсится в 'wav' при нормализации, форма выбора не даёт.
 */
export interface GroqProvider extends BaseProvider {
  kind: 'groq';
  apiKey: string;
}

/**
 * Ollama Cloud (только LLM): hosted-модели ollama.com по Bearer-ключу
 * (ollama.com/settings/keys), baseURL фиксирован (OLLAMA_CLOUD_BASE_URL). Модели —
 * облачный каталог, имена БЕЗ суффикса `-cloud` (тот нужен только гибридному
 * режиму через локальный ollama).
 */
export interface OllamaCloudProvider extends BaseProvider {
  kind: 'ollama-cloud';
  apiKey: string;
}

/**
 * OpenCode (только LLM): обычный API-ключ, протокол — по модели (openCodeProtocol
 * в ai/provider.ts). Один kind на оба
 * плана — `plan` выбирает baseURL (OPENCODE_BASE_URLS) и каталог моделей: Go —
 * подписка со своим набором моделей, Zen — pay-per-request.
 */
export interface OpenCodeProvider extends BaseProvider {
  kind: 'opencode';
  plan: OpenCodePlan;
  apiKey: string;
}

/**
 * Ollama / LM Studio Local (только LLM): единый kind для обоих локальных серверов
 * (OpenAI-совместимые: ollama — http://localhost:11434/v1, LM Studio —
 * http://localhost:1234/v1). baseURL вводится (порты у всех свои), ключ не нужен
 * (поле не предусмотрено — локальные серверы его не проверяют).
 */
export interface OllamaLmStudioProvider extends BaseProvider {
  kind: 'ollama-lmstudio';
  baseURL: string;
}

/**
 * Mistral La Plateforme (LLM + STT): нужен только ключ, baseURL фиксирован
 * (MISTRAL_BASE_URL). LLM — chat/completions; STT — Voxtral через стандартный
 * OpenAI multipart /audio/transcriptions (модели voxtral-*).
 */
export interface MistralProvider extends BaseProvider {
  kind: 'mistral';
  apiKey: string;
}

/** DeepSeek (только LLM): нужен только ключ, baseURL фиксирован (DEEPSEEK_BASE_URL). */
export interface DeepSeekProvider extends BaseProvider {
  kind: 'deepseek';
  apiKey: string;
}

/**
 * Z.AI (модели GLM; только LLM): нужен только ключ, baseURL фиксирован
 * (ZAI_BASE_URL). Международная платформа z.ai (НЕ китайская bigmodel.cn — там
 * отдельные аккаунты/ключи). Flash-модели (glm-*-flash) бесплатные.
 * ⚠️ Весь каталог GLM — гибридно-думающий с thinking ПО УМОЛЧАНИЮ (пауза перед
 * первым словом ~3+ с) — адаптер LLM шлёт `thinking:{type:'disabled'}` каждым
 * запросом (см. agent/loop.ts).
 */
export interface ZaiProvider extends BaseProvider {
  kind: 'zai';
  apiKey: string;
}

/** Cerebras (только LLM): ключ, baseURL фиксирован. Каталог крошечный и быстро ротируется. */
export interface CerebrasProvider extends BaseProvider {
  kind: 'cerebras';
  apiKey: string;
}

/**
 * NVIDIA (только LLM — Riva STT/TTS на другом API, см. комментарий у ProviderKind):
 * ключ с build.nvidia.com, baseURL фиксирован. Каталог /v1/models ПУБЛИЧНЫЙ.
 */
export interface NvidiaProvider extends BaseProvider {
  kind: 'nvidia';
  apiKey: string;
}

/** Together AI (только LLM): ключ, baseURL фиксирован. Id моделей HF-стиля, регистрозависимые. */
export interface TogetherProvider extends BaseProvider {
  kind: 'together';
  apiKey: string;
}

/**
 * Fireworks AI (только LLM): ключ, baseURL фиксирован (с /inference/). Id моделей
 * длинные, с префиксом accounts/fireworks/models/.
 */
export interface FireworksProvider extends BaseProvider {
  kind: 'fireworks';
  apiKey: string;
}

/** Moonshot / Kimi (только LLM): ключ с platform.moonshot.ai (не .cn), baseURL фиксирован. */
export interface MoonshotProvider extends BaseProvider {
  kind: 'moonshot';
  apiKey: string;
}

/** MiniMax (только LLM): ключ с международной платформы, baseURL фиксирован. Id регистрозависимые. */
export interface MiniMaxProvider extends BaseProvider {
  kind: 'minimax';
  apiKey: string;
}

/**
 * Deepgram (STT + TTS, свой wire — см. комментарий у ProviderKind): нужен только
 * ключ (`Token`-заголовок), baseURL фиксирован. STT: `model` (nova-3/nova-2…) +
 * `language` (опц.; пусто = дефолт модели en, НЕ автодетект). TTS: `model` = голос
 * (aura-2-*), `voice` не используется, `format` всегда 'pcm' (форсится).
 */
export interface DeepgramProvider extends BaseProvider {
  kind: 'deepgram';
  apiKey: string;
}

/**
 * xAI / Grok (LLM + STT + TTS): Bearer-ключ (console.x.ai), baseURL фиксирован.
 * LLM — OpenAI-путь; STT/TTS — свои model-less эндпоинты (`model` хранится пустым).
 * TTS: `voice` = voice_id (eve/ara/…), `language` всегда 'auto' (шлёт адаптер —
 * агент многоязычный), `format` = codec (pcm/mp3/wav).
 */
export interface XaiProvider extends BaseProvider {
  kind: 'xai';
  apiKey: string;
}

/** OpenAI (LLM + STT + TTS): эталонный OpenAI wire, нужен только ключ, baseURL фиксирован. */
export interface OpenAIProvider extends BaseProvider {
  kind: 'openai';
  apiKey: string;
}

/**
 * Google Gemini (AI Studio; LLM + TTS): ключ aistudio.google.com, baseURL
 * фиксирован (OpenAI-прослойка — LLM; TTS ходит в нативный Interactions API,
 * `format` всегда 'pcm' — форсится в moduleExtras, `voice` обязателен).
 * ⚠️ Гео-фильтр API по IP — см. ProviderKind.
 */
export interface GeminiProvider extends BaseProvider {
  kind: 'gemini';
  apiKey: string;
}

/**
 * Alibaba Cloud Model Studio / DashScope international (Qwen; LLM + STT + TTS):
 * нужен только ключ (Bearer, кабинеты Model Studio ИЛИ qwencloud.com — ключи
 * общие), baseURL фиксирован. Особенности wire (см. ProviderKind):
 * `enable_thinking:false` у LLM, data-URL-аудио у STT, нативный SSE-синтез у TTS
 * (`format` всегда 'pcm' — форсится в moduleExtras, `voice` обязателен).
 */
export interface AlibabaProvider extends BaseProvider {
  kind: 'alibaba';
  apiKey: string;
}

/**
 * Fish Audio (STT + TTS, свой wire — см. комментарий у ProviderKind): нужен
 * только Bearer-ключ, baseURL фиксирован. TTS: `model` = бэкенд-модель
 * (заголовок; s2.1-pro-free бесплатна), `voice` = reference_id голоса
 * (обязателен: поведение без него не документировано), `format` всегда 'pcm'
 * (форсится, 24 кГц). STT: model-less (`model` пустой), `language` опц.
 * (пусто = автодетект).
 */
export interface FishAudioProvider extends BaseProvider {
  kind: 'fishaudio';
  apiKey: string;
}

export type ProviderConfig =
  | OpenAICompatibleProvider
  | OpenRouterProvider
  | LocalProvider
  | ElevenLabsProvider
  | GroqProvider
  | OllamaCloudProvider
  | OpenCodeProvider
  | OllamaLmStudioProvider
  | MistralProvider
  | DeepSeekProvider
  | ZaiProvider
  | CerebrasProvider
  | NvidiaProvider
  | TogetherProvider
  | FireworksProvider
  | MoonshotProvider
  | MiniMaxProvider
  | DeepgramProvider
  | XaiProvider
  | OpenAIProvider
  | GeminiProvider
  | AlibabaProvider
  | FishAudioProvider;

/** Состояние одного модуля: список провайдеров + выбранный активный (или null). */
export interface ModuleConfig {
  providers: ProviderConfig[];
  selectedId: string | null;
  /**
   * Тумблер модуля: false — модуль выключен пользователем (свитчер на
   * карточке ModulesPage). Отсутствие записи = включён (дефолт ON).
   * Выключенный модуль для пайплайна выглядит как «нет активного провайдера»
   * (getActiveProvider → null), но UI различает состояния через ModuleAvailability.
   */
  enabled?: boolean;
}

/** Полная карта настроек модулей (хранится в electron-store под ключом `modules`). */
export type ModulesSettings = Record<ModuleId, ModuleConfig>;

/**
 * Доступность модуля — тристейт для статусов UI: `active` — провайдер
 * выбран и модуль включён; `disabled` — провайдер выбран, но модуль выключен
 * свитчером (отдельно от состояния «не настроен»);
 * `not-configured` — активного провайдера нет. Потребители пайплайна
 * (requireProvider/warmup/промпт) различие disabled/not-configured не используют —
 * оно нужно статусам и модалкам (kind ошибки `disabled` с кнопкой включения).
 */
export type ModuleAvailability = 'active' | 'disabled' | 'not-configured';

/**
 * Резолв активного провайдера в обращение к API: baseURL зависит от kind
 * (openrouter — фиксирован), ключ — где применим. Используется адаптерами
 * (через IPC `modules:getActive`) и при отображении.
 */
export interface ResolvedEndpoint {
  baseURL: string;
  apiKey: string;
}

const MODULE_IDS: readonly ModuleId[] = ['stt', 'llm', 'tts'];
const PROVIDER_KINDS: readonly ProviderKind[] = [
  'openai-compatible',
  'openrouter',
  'local',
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
const TTS_FORMATS: readonly TTSFormat[] = ['pcm', 'mp3', 'wav'];
const OPENCODE_PLANS: readonly OpenCodePlan[] = ['go', 'zen'];

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && (MODULE_IDS as readonly string[]).includes(value);
}

export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && (PROVIDER_KINDS as readonly string[]).includes(value);
}

export function isTTSFormat(value: unknown): value is TTSFormat {
  return typeof value === 'string' && (TTS_FORMATS as readonly string[]).includes(value);
}

export function isOpenCodePlan(value: unknown): value is OpenCodePlan {
  return typeof value === 'string' && (OPENCODE_PLANS as readonly string[]).includes(value);
}

/**
 * Базовый URL обращения к провайдеру: у «брендовых» kind он фиксированный
 * (openrouter/elevenlabs/groq/ollama-cloud; opencode — по плану), у generic и
 * локальных — из конфига.
 */
export function resolveBaseURL(provider: ProviderConfig): string {
  if (provider.kind === 'openrouter') return OPENROUTER_BASE_URL;
  if (provider.kind === 'elevenlabs') return ELEVENLABS_BASE_URL;
  if (provider.kind === 'groq') return GROQ_BASE_URL;
  if (provider.kind === 'ollama-cloud') return OLLAMA_CLOUD_BASE_URL;
  if (provider.kind === 'opencode') return OPENCODE_BASE_URLS[provider.plan];
  if (provider.kind === 'mistral') return MISTRAL_BASE_URL;
  if (provider.kind === 'deepseek') return DEEPSEEK_BASE_URL;
  if (provider.kind === 'zai') return ZAI_BASE_URL;
  if (provider.kind === 'cerebras') return CEREBRAS_BASE_URL;
  if (provider.kind === 'nvidia') return NVIDIA_BASE_URL;
  if (provider.kind === 'together') return TOGETHER_BASE_URL;
  if (provider.kind === 'fireworks') return FIREWORKS_BASE_URL;
  if (provider.kind === 'moonshot') return MOONSHOT_BASE_URL;
  if (provider.kind === 'minimax') return MINIMAX_BASE_URL;
  if (provider.kind === 'deepgram') return DEEPGRAM_BASE_URL;
  if (provider.kind === 'xai') return XAI_BASE_URL;
  if (provider.kind === 'openai') return OPENAI_API_BASE_URL;
  if (provider.kind === 'gemini') return GEMINI_BASE_URL;
  if (provider.kind === 'alibaba') return ALIBABA_BASE_URL;
  if (provider.kind === 'fishaudio') return FISHAUDIO_BASE_URL;
  return provider.baseURL;
}

/** Ключ провайдера (у local может отсутствовать → пустая строка). */
export function resolveApiKey(provider: ProviderConfig): string {
  return 'apiKey' in provider && provider.apiKey ? provider.apiKey : '';
}
