// ============================================
// AGENT LOOP — агентский цикл на Vercel AI SDK
// ============================================
// Заменяет ручной SSE-парсинг на цикл AI SDK `streamText`/`generateText`. Оперирует
// модельными сообщениями AI SDK (`ModelMessage[]`) — оркестратор хранит контекст
// именно в этом формате, чтобы tool-call/tool-result сохранялись в истории хода и
// модель помнила свои действия на следующих ходах (полный транскрипт).
//
// Здесь инкапсулировано всё, где наша модель встречается с AI SDK:
//   1) сборка LLM-модели из активного провайдера раздела Modules;
//   2) разбор `fullStream` (текст + tool-call/tool-result/tool-error → колбэки);
//   3) транскрипт хода (`response.messages`) → дружелюбные записи для сессии;
//   4) реконструкция `ModelMessage[]` из персиста сессии (загрузка истории).
// Отмена хода — через abortSignal; при abort отдаём уже собранный текст.

import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import {
  streamText,
  generateText,
  stepCountIs,
  wrapLanguageModel,
  extractReasoningMiddleware,
  type JSONValue,
  type LanguageModel,
  type LanguageModelMiddleware,
  type ModelMessage,
  type ToolSet,
  type AssistantModelMessage,
  type ToolModelMessage,
} from 'ai';
import {
  requireProvider,
  openRouterAttribution,
  openCodeRouting,
  openCodeProtocol,
  type OpenCodeProtocol,
} from '../ai/provider';
import { resolveApiKey, resolveBaseURL, type ProviderConfig } from '../modules/types';
import { AGENT_CONFIG as CFG } from './config';
import { buildCompactionInstruction, renderTranscript } from './compaction';
import { takePendingImages, clearPendingImages } from './tools/native/vision-stash';

// Языковая модель из активного LLM-провайдера. baseURL/ключ/модель резолвятся так
// же, как раньше (openrouter — фиксированный baseURL, local — ключ опционален).
// createOpenAICompatible сам дошивает `/chat/completions` к baseURL. Исключение —
// модели OpenCode с родным протоколом поставщика: отдельная ветка ниже.
//
// Reasoning-модели: часть провайдеров не отделяет рассуждения на
// сервере и льёт сырые `<think>…</think>` прямо в content (прецедент —
// minimax-m3 на OpenCode Go; так же ведут себя R1/Qwen-thinking на локальных
// серверах). extractReasoningMiddleware вырезает эти блоки из текста (и стрима)
// в отдельный reasoning-канал, который мы не показываем и не озвучиваем; моделям
// без тегов middleware — no-op, поэтому вешаем безусловно на все kind.
//
// providerOptions — kind-специфичные поля тела запроса (AI SDK мёржит содержимое
// providerOptions[имя провайдера] в JSON запроса; ⚠️ известные SDK поля — в
// camelCase: `reasoningEffort` он сам кладёт в `reasoning_effort`, а сырой
// `reasoning_effort` ПЕРЕЗАПИСАЛ бы undefined'ом). Реасонинг перед ответом для
// голосового компаньона неприемлем (многосекундная пауза до первого звука),
// поэтому для отдельных провайдеров отключаем рассуждения или ограничиваем
// их глубину в providerOptionsFor.
// - alibaba: явно передаём enable_thinking:false. В проверках DashScope
//   с включёнными рассуждениями задержка до первого фрагмента достигала 9–45 с.
// - zai: отключаем рассуждения, когда модель это позволяет. На glm-4.5-flash
//   время до первого фрагмента сократилось с 3.25 до 1.36 с. Для GLM начиная
//   с 5.3 отключение приводило к ошибке 1210, а глубина по умолчанию была max.
//   Для этой ветки включаем рассуждения с глубиной low (isZaiForcedThinking).
// - openai: для GPT-5.6 и GPT-6 в /chat/completions задаём reasoningEffort: 'none'.
//   Без этого проверенные Luna, Sol и Terra отклоняли запросы с инструментами.
//   Этот путь несовместим с GPT-6 Astra. Она отвергала 'none' и требовала
//   /responses для инструментов. Другим сериям параметр не передаём,
//   поскольку, например, gpt-4o-mini его не поддерживает.
// - together: ограничиваем глубину для семейства Muse-Glimmer. На Muse-Glimmer-30B
//   при reasoningEffort: 'low' первое слово приходило через 0.9–1.3 с вместо
//   3.0–5.8 с на запросе с 12 инструментами. Отключение через reasoning.enabled
//   не дало эффекта. Другие модели каталога могут отклонить параметр.
// - fireworks: DeepSeek V4.1 Flash и MiniMax M3.1 Flash думают по
//   умолчанию; `reasoning_effort:'none'` выключает думание: ответ по картинке
//   1.3–2.9 → 0.7–1.2 с на реалистичном ходе агента (~5.7K токенов, 25 тулов),
//   вызов тула 0.6–2.1 → 0.55–0.9 с. Остальным моделям Fireworks не шлём: gpt-oss
//   и Muse Spark `none` отвергают (400), а Qwen 3.8 Max с `none` вместо вызова
//   take_screenshot выдумала содержимое экрана.
// У остальных kind providerOptions нет: там thinking — свойство конкретной
// модели, лечится выбором модели (пресеты курируются на non-thinking).
interface LlmHandle {
  model: LanguageModel;
  /** Пробрасывается в streamText/generateText как есть (undefined — не слать). */
  providerOptions?: Record<string, Record<string, JSONValue>>;
  /**
   * Заголовки УРОВНЯ ВЫЗОВА (streamText/generateText). ⚠️ User-Agent можно задать
   * только здесь: заголовки вызова перекрывают заголовки провайдера, а ядро AI SDK
   * кладёт в вызов свой UA — заданный в createOpenAICompatible молча затирался
   * и только в самом запросе SDK дописывает к
   * нашему UA свой суффикс.
   */
  headers?: Record<string, string>;
}

/**
 * Модели Z.AI с принудительным thinking: GLM-5.3 и новее (glm-5.3 / -flash /
 * -flashx — docs.z.ai «Migrate to GLM-5.3»). Версия разбирается из id; id без
 * «major.minor» (glm-5v-turbo, glm-5) — прежние гибриды.
 */
function isZaiForcedThinking(model: string): boolean {
  const m = /^glm-(\d+)\.(\d+)/i.exec(model.trim());
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 5 || (major === 5 && minor >= 3);
}

/** Серия OpenAI, которой для tools в chat/completions нужен reasoning_effort 'none'. */
const OPENAI_NO_REASONING_FOR_TOOLS_RE = /^gpt-(?:5\.6|6(?:\.\d+)?)(?:-|$)/i;

/** Модели Together, думающие по умолчанию: им шлём минимальную глубину reasoning. */
const TOGETHER_LOW_REASONING_RE = /^meta-models\/Muse-Glimmer-/i;

/**
 * Модели Fireworks, у которых думание выключается `reasoning_effort:'none'`. Семейство —
 * по имени после префикса `accounts/fireworks/models|routers/`: варианты `-1017`, `-spot`.
 */
const FIREWORKS_NO_REASONING_RE = /\/(?:deepseek-v4p1-flash|minimax-m3p1-flash)(?:-[\w-]+)?$/i;

function providerOptionsFor(provider: ProviderConfig): LlmHandle['providerOptions'] {
  switch (provider.kind) {
    case 'alibaba':
      return { alibaba: { enable_thinking: false } };
    case 'zai':
      return isZaiForcedThinking(provider.model)
        ? { zai: { thinking: { type: 'enabled' }, reasoningEffort: 'low' } }
        : { zai: { thinking: { type: 'disabled' } } };
    case 'openai':
      return OPENAI_NO_REASONING_FOR_TOOLS_RE.test(provider.model.trim())
        ? { openai: { reasoningEffort: 'none' } }
        : undefined;
    case 'together':
      return TOGETHER_LOW_REASONING_RE.test(provider.model.trim())
        ? { together: { reasoningEffort: 'low' } }
        : undefined;
    case 'fireworks':
      return FIREWORKS_NO_REASONING_RE.test(provider.model.trim())
        ? { fireworks: { reasoningEffort: 'none' } }
        : undefined;
    default:
      return undefined;
  }
}

/**
 * OpenAI: вся серия gpt-5.x (5.4-mini/nano, 5.5, 5.6-*) ОТВЕРГАЕТ `max_tokens`
 * и требуют max_completion_tokens. По умолчанию совместимый адаптер отправляет
 * `max_tokens`. `max_completion_tokens` принимают все чат-модели OpenAI (gpt-4o-mini
 * тоже) — поэтому для kind openai переименовываем поле всегда. Хук SDK
 * transformRequestBody срабатывает и в стриме, и в блокирующем пути.
 */
function toMaxCompletionTokens(body: Record<string, unknown>): Record<string, unknown> {
  if (body.max_tokens === undefined) return body;
  const { max_tokens: maxTokens, ...rest } = body;
  return { ...rest, max_completion_tokens: maxTokens };
}

// openai-compatible 2.0.51 сохраняет подпись под именем адаптера (gemini),
// но сериализует в tool_calls только google.thoughtSignature. Подставляем
// ключ google в запросе к AI Studio, чтобы при смене провайдера подпись
// из общей истории не уехала на чужой /chat/completions.
const geminiToolSignatures: LanguageModelMiddleware = {
  specificationVersion: 'v3',
  transformParams: async ({ params }) => ({
    ...params,
    prompt: params.prompt.map((message) => {
      if (message.role !== 'assistant') return message;
      const content = message.content.map((part) => {
        const signature = part.providerOptions?.gemini?.thoughtSignature;
        if (part.type !== 'tool-call' || typeof signature !== 'string') return part;
        return {
          ...part,
          providerOptions: {
            ...part.providerOptions,
            google: { ...part.providerOptions?.google, thoughtSignature: signature },
          },
        };
      });
      return { ...message, content };
    }),
  }),
};

// ------------------------------------------------- OpenCode: родные протоколы

// Для OpenCode выбираем адаптер по openCodeProtocol. Версии пакетов
// @ai-sdk/google, @ai-sdk/anthropic и @ai-sdk/openai согласованы с ai,
// чтобы внутренние пакеты SDK не дублировались.

/** Для GPT-6 и новее явно включаем forceReasoning в адаптере Responses. */
const OPENCODE_FORCE_REASONING_RE = /^gpt-(?:[6-9]|\d{2,})(?:[.-]|$)/i;

/** Muse Spark (Meta): думает по умолчанию, `none` не принимает — только `minimal` и выше. */
const OPENCODE_MUSE_SPARK_RE = /^muse-spark-/i;

/** Глубина reasoning для responses-моделей OpenCode, которым её нужно задать явно. */
function openCodeReasoningEffort(model: string): string | undefined {
  if (OPENCODE_MUSE_SPARK_RE.test(model)) return 'minimal';
  if (OPENCODE_FORCE_REASONING_RE.test(model)) return 'low';
  return undefined;
}

/**
 * Поля запроса для родных протоколов OpenCode (ключ — имя провайдера SDK):
 * - google: Gemini 3+ thinking не выключается — просим самую мелкую глубину, которую
 *   принимают все модели линейки (`minimal` есть только у Flash);
 * - responses: `store:false` — иначе SDK на следующем шаге шлёт вместо прошлых реплик
 *   и вызовов ссылки `item_reference` на сохранённые у OpenAI ответы, которых шлюз не
 *   знает. GPT-6+ и Muse Spark помечаем reasoning-моделями (иначе SDK выбросит глубину)
 *   и просим мелкую глубину: Muse Spark с дефолтной съедал весь maxTokens на
 *   рассуждения и отвечал пустотой (`minimal` — ответ 0.6–1.7 с);
 *   Grok и GPT-6 Luna на дефолте/`low` отвечали за 1–3 с;
 * - anthropic: thinking у Claude по умолчанию выключен — ничего не шлём.
 */
function openCodeProviderOptions(
  model: string,
  protocol: OpenCodeProtocol,
): LlmHandle['providerOptions'] {
  switch (protocol) {
    case 'google':
      // `minimal` Argon отвергает (400) — берём `low`.
      return { google: { thinkingConfig: { thinkingLevel: 'low' } } };
    case 'responses': {
      const effort = openCodeReasoningEffort(model.trim());
      return {
        openai: {
          store: false,
          ...(effort ? { forceReasoning: true, reasoningEffort: effort } : {}),
        },
      };
    }
    default:
      return undefined;
  }
}

type ModelPrompt = Parameters<
  NonNullable<LanguageModelMiddleware['transformParams']>
>[0]['params']['prompt'];

/**
 * Гигиена истории для родных протоколов OpenCode. Наш контекст рассчитан на терпимый
 * /chat/completions, а родные API строже:
 * - пустые текстовые части ответа (реплика из одного reasoning после
 *   stripReasoningParts, ход без текста в персисте) Anthropic отвергает («text content
 *   blocks must be non-empty»), у Gemini остаётся сообщение без parts — выкидываем, и
 *   ответ, оставшийся без частей, тоже;
 * - responses: id элементов прошлых ответов (`providerOptions.openai.itemId`) связывает
 *   их с reasoning-элементами того же ответа, а reasoning мы вырезаем (stripReasoningParts)
 *   — шлём историю без id, самостоятельными элементами, как в /chat/completions.
 */
function cleanOpenCodePrompt(prompt: ModelPrompt, protocol: OpenCodeProtocol): ModelPrompt {
  const out: ModelPrompt = [];
  for (const message of prompt) {
    if (message.role !== 'assistant') {
      out.push(message);
      continue;
    }
    const content = message.content
      .filter((part) => part.type !== 'text' || part.text.trim() !== '')
      .map((part) => {
        if (protocol !== 'responses' || part.providerOptions?.openai?.itemId == null) return part;
        const openai = { ...part.providerOptions.openai };
        delete openai.itemId;
        return { ...part, providerOptions: { ...part.providerOptions, openai } };
      });
    if (content.length > 0) out.push({ ...message, content });
  }
  return out;
}

function openCodePromptHygiene(protocol: OpenCodeProtocol): LanguageModelMiddleware {
  return {
    specificationVersion: 'v3',
    transformParams: async ({ params }) => ({
      ...params,
      prompt: cleanOpenCodePrompt(params.prompt, protocol),
    }),
  };
}

/** Модель до обёрток (то, что принимает wrapLanguageModel). */
type BaseLanguageModel = Parameters<typeof wrapLanguageModel>[0]['model'];

function createOpenCodeNativeModel(
  provider: ProviderConfig,
  protocol: Exclude<OpenCodeProtocol, 'chat'>,
): BaseLanguageModel {
  const settings = { baseURL: resolveBaseURL(provider), apiKey: resolveApiKey(provider) };
  switch (protocol) {
    case 'google':
      return createGoogleGenerativeAI(settings)(provider.model);
    case 'anthropic':
      return createAnthropic(settings)(provider.model);
    case 'responses':
      return createOpenAI(settings).responses(provider.model);
  }
}

// sessionId — id текущей сессии разговора: OpenCode маршрутизирует и кэширует по
// нему (openCodeRouting); другим kind'ам не нужен.
function createLlmModel(sessionId?: string | null): LlmHandle {
  const provider = requireProvider('llm');
  const protocol = provider.kind === 'opencode' ? openCodeProtocol(provider.model) : 'chat';
  const reasoningTags = extractReasoningMiddleware({ tagName: 'think' });
  let model: LanguageModel;
  let providerOptions: LlmHandle['providerOptions'];
  if (protocol === 'chat') {
    const apiKey = resolveApiKey(provider);
    const compat = createOpenAICompatible({
      name: provider.kind,
      baseURL: resolveBaseURL(provider),
      ...(apiKey ? { apiKey } : {}),
      // Атрибуция приложения в OpenRouter (для не-openrouter — пусто). headers
      // дошиваются в каждый запрос /chat/completions.
      headers: openRouterAttribution(provider),
      ...(provider.kind === 'openai' ? { transformRequestBody: toMaxCompletionTokens } : {}),
    });
    model = wrapLanguageModel({
      model: compat.chatModel(provider.model),
      middleware:
        provider.kind === 'gemini' ? [reasoningTags, geminiToolSignatures] : reasoningTags,
    });
    providerOptions = providerOptionsFor(provider);
  } else {
    model = wrapLanguageModel({
      model: createOpenCodeNativeModel(provider, protocol),
      middleware: [reasoningTags, openCodePromptHygiene(protocol)],
    });
    providerOptions = openCodeProviderOptions(provider.model, protocol);
  }
  // Маршрутизация OpenCode (id разговора + свой User-Agent) — уровнем вызова, см.
  // LlmHandle.headers; для прочих kind — пусто. Годится любому SDK.
  const routing = openCodeRouting(provider, sessionId);
  return {
    model,
    ...(providerOptions ? { providerOptions } : {}),
    ...(Object.keys(routing).length > 0 ? { headers: routing } : {}),
  };
}

// Вынести system-сообщения в отдельное поле `system` (AI SDK предпочитает так),
// остальное оставить как messages. На практике system одно (собранный промпт).
function splitSystem(messages: ModelMessage[]): { system?: string; rest: ModelMessage[] } {
  const systemParts: string[] = [];
  const rest: ModelMessage[] = [];
  for (const m of messages) {
    if (m.role === 'system') systemParts.push(m.content);
    else rest.push(m);
  }
  return { system: systemParts.length ? systemParts.join('\n\n') : undefined, rest };
}

/** Инфо о вызове инструмента (для чипа/озвучки в UI). */
export interface ToolCallInfo {
  id: string;
  name: string;
  args: unknown;
}

/** Инфо о результате инструмента (ok=false — execute вернул ошибку/бросил). */
export interface ToolResultInfo {
  id: string;
  name: string;
  ok: boolean;
}

/** Колбэки разбора стрима хода. */
export interface AgentTurnHandlers {
  onTextDelta?: (piece: string) => void;
  /** Модель решила вызвать инструмент (до/в момент исполнения). */
  onToolCall?: (info: ToolCallInfo) => void;
  /** Инструмент отработал (или упал) — обновить чип. */
  onToolResult?: (info: ToolResultInfo) => void;
}

/** Тюнинг запроса (провайдер сюда не входит — он из Modules). */
export interface AgentTurnOptions {
  maxRetries?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Инструменты текущего хода (пусто/undefined → обычный ответ без цикла). */
  tools?: ToolSet;
  /** Id текущей сессии разговора (маршрутизация OpenCode, см. openCodeRouting). */
  sessionId?: string | null;
}

/** Результат хода: текст (для озвучки/лога) + сгенерированные сообщения (контекст). */
export interface AgentTurnResult {
  text: string;
  /** Сообщения хода AI SDK (assistant + tool) — дописываются в контекст. */
  responseMessages: ModelMessage[];
}

const hasTools = (tools?: ToolSet): tools is ToolSet =>
  tools != null && Object.keys(tools).length > 0;

// Reasoning-эхо (прецедент Cerebras gpt-oss-120b): модель/middleware
// кладут рассуждения в assistant-сообщение reasoning-частью, а на следующем шаге
// цикла (после tool-вызова) провайдерский адаптер сериализует её обратно в
// свойство `reasoning_content` ЗАПРОСА. Лояльные серверы игнорируют незнакомое
// поле, строгие отвергают весь запрос (Cerebras: 400 wrong_api_format; DeepSeek
// документирует то же для reasoning_content во входе). Эхо прежних рассуждений
// моделям не нужно — вырезаем reasoning-части из assistant-сообщений перед
// каждым шагом и из возвращаемого транскрипта (в контекст/персист не попадают).
function stripReasoningParts(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((m) => {
    if (m.role !== 'assistant') return m;
    const am = m as AssistantModelMessage;
    if (typeof am.content === 'string') return m;
    const filtered = am.content.filter((p) => p.type !== 'reasoning');
    if (filtered.length === am.content.length) return m;
    // Полностью «рассуждательное» сообщение схлопываем в пустой текст (пустой
    // массив частей провайдеры принимают хуже, чем пустую строку).
    return { ...am, content: filtered.length > 0 ? filtered : '' };
  });
}

// Зрение: доставка скриншота модели. OpenAI-совместимый провайдер не
// принимает изображение в роли `tool`, поэтому take_screenshot кладёт PNG в stash и
// возвращает текст, а здесь — ПЕРЕД следующим шагом — мы подкладываем картинку как
// user-сообщение с image-частью (провайдер делает image_url). Эфемерно: оверрайд
// идёт только во ВХОД шага, в response.messages/контекст/персист картинка не попадает
// (сессии лёгкие). prepareStep вызывается каждый шаг с «канонiческими» messages (без
// прежних инъекций) — поэтому повторная подкладка идемпотентна, без накопления дублей.
// Сюда же — вырезание reasoning-эха (stripReasoningParts выше): фильтр по той же
// причине идемпотентен.
function agentPrepareStep({ messages }: { messages: ModelMessage[] }): {
  messages?: ModelMessage[];
} {
  const base = stripReasoningParts(messages);
  const pending = takePendingImages();
  if (pending.size === 0) return { messages: base };
  const ids = new Set<string>();
  for (const m of base) {
    if (m.role !== 'tool') continue;
    for (const part of (m as ToolModelMessage).content) {
      if (part.type === 'tool-result' && pending.has(part.toolCallId)) ids.add(part.toolCallId);
    }
  }
  if (ids.size === 0) return { messages: base };
  const imageMsgs: ModelMessage[] = [...ids].map((id) => {
    const shot = pending.get(id)!;
    return {
      role: 'user',
      content: [
        { type: 'text', text: shot.label },
        { type: 'file', data: shot.data, mediaType: shot.mediaType },
      ],
    };
  });
  return { messages: [...base, ...imageMsgs] };
}

// Собрать responseMessages устойчиво к отмене/частичному ответу: если SDK не отдал
// сообщения (abort), синтезируем assistant-сообщение из собранного текста.
function fallbackMessages(responseMessages: ModelMessage[], text: string): ModelMessage[] {
  if (responseMessages.length > 0) return responseMessages;
  return text.trim() ? [{ role: 'assistant', content: text.trim() }] : [];
}

/**
 * Стриминговый ход через цикл AI SDK. Разбирает `fullStream` (текст → onTextDelta,
 * tool-call/result → колбэки), затем берёт `response.messages` для контекста.
 * Бросает на ошибке стрима — оркестратор ловит и уходит в блокирующий фолбэк.
 */
export async function runAgentTurn(
  messages: ModelMessage[],
  handlers: AgentTurnHandlers = {},
  opts: AgentTurnOptions = {},
): Promise<AgentTurnResult> {
  const { model, providerOptions, headers } = createLlmModel(opts.sessionId);
  const { system, rest } = splitSystem(messages);
  clearPendingImages(); // снять остатки картинок прошлого хода

  const result = streamText({
    model,
    ...(system != null ? { system } : {}),
    messages: rest,
    ...(opts.maxTokens != null ? { maxOutputTokens: opts.maxTokens } : {}),
    ...(hasTools(opts.tools) ? { tools: opts.tools } : {}),
    ...(providerOptions ? { providerOptions } : {}),
    ...(headers ? { headers } : {}),
    stopWhen: stepCountIs(CFG.llm.maxSteps),
    prepareStep: agentPrepareStep,
    abortSignal: opts.signal,
  });

  let assembled = '';
  for await (const part of result.fullStream) {
    switch (part.type) {
      case 'text-delta':
        assembled += part.text;
        handlers.onTextDelta?.(part.text);
        break;
      case 'tool-call':
        handlers.onToolCall?.({ id: part.toolCallId, name: part.toolName, args: part.input });
        break;
      case 'tool-result':
        handlers.onToolResult?.({
          id: part.toolCallId,
          name: part.toolName,
          ok: !isFailedToolOutput(part.output),
        });
        break;
      case 'tool-error':
        // В лог: сюда же приходит вызов тула, которого нет в наборе хода
        // (выключен в Settings → Tools) — AI SDK отдаёт его модели ошибкой, ход продолжается.
        console.warn(
          `[Agent][tool] ${part.toolName} failed: ` +
            (part.error instanceof Error ? part.error.message : String(part.error)),
        );
        handlers.onToolResult?.({ id: part.toolCallId, name: part.toolName, ok: false });
        break;
      case 'error':
        // Ошибка стрима эмитится частью, а не throw'ом — пробрасываем как throw.
        throw part.error;
    }
  }

  // response.messages автоматически консумит стрим; на abort может реджектнуться —
  // тогда отдаём синтезированный assistant из собранного текста.
  let responseMessages: ModelMessage[] = [];
  try {
    ({ messages: responseMessages } = await result.response);
  } catch {
    /* abort/частичный ответ — упадём на fallbackMessages */
  }
  return {
    text: assembled.trim(),
    // Контекст следующих ходов тоже без reasoning-эха (см. stripReasoningParts).
    responseMessages: stripReasoningParts(fallbackMessages(responseMessages, assembled)),
  };
}

/**
 * Блокирующий ход через `generateText` (фолбэк, когда стрим упал до первого звука).
 * Тоже ведёт цикл инструментов, если они переданы. Возвращает текст + транскрипт.
 */
export async function runAgentTurnBlocking(
  messages: ModelMessage[],
  opts: AgentTurnOptions = {},
): Promise<AgentTurnResult> {
  const { model, providerOptions, headers } = createLlmModel(opts.sessionId);
  const { system, rest } = splitSystem(messages);
  clearPendingImages(); // снять остатки картинок прошлого хода

  const result = await generateText({
    model,
    maxRetries: opts.maxRetries,
    ...(system != null ? { system } : {}),
    messages: rest,
    ...(opts.maxTokens != null ? { maxOutputTokens: opts.maxTokens } : {}),
    ...(hasTools(opts.tools) ? { tools: opts.tools } : {}),
    ...(providerOptions ? { providerOptions } : {}),
    ...(headers ? { headers } : {}),
    stopWhen: stepCountIs(CFG.llm.maxSteps),
    prepareStep: agentPrepareStep,
    abortSignal: opts.signal,
  });

  const text = result.text.trim();
  return {
    text,
    // Контекст следующих ходов тоже без reasoning-эха (см. stripReasoningParts).
    responseMessages: stripReasoningParts(fallbackMessages(result.response.messages, text)),
  };
}

/**
 * Суммаризация диалога для компакции. Отдельный НЕ-агентский вызов LLM
 * (без инструментов): активному провайдеру отдаём инструкцию-формат как `system` и
 * транскрипт диалога одним user-сообщением (транскрипт надёжнее сырых tool-сообщений
 * у разных провайдеров и провайдер-агностичен), получаем структурированное резюме
 * текстом. Бросает на ошибке — оркестратор её ловит и оставляет контекст как есть.
 */
export async function summarizeConversation(
  convo: ModelMessage[],
  opts: {
    prevSummary?: string | null;
    maxTokens?: number;
    signal?: AbortSignal;
    sessionId?: string | null;
  } = {},
): Promise<string> {
  const { model, providerOptions, headers } = createLlmModel(opts.sessionId);
  const result = await generateText({
    model,
    system: buildCompactionInstruction(opts.prevSummary ?? null),
    messages: [{ role: 'user', content: renderTranscript(convo) }],
    ...(opts.maxTokens != null ? { maxOutputTokens: opts.maxTokens } : {}),
    ...(providerOptions ? { providerOptions } : {}),
    ...(headers ? { headers } : {}),
    abortSignal: opts.signal,
  });
  return result.text.trim();
}

// ------------------------------------------------------ транскрипт ↔ контекст

/** Вызов инструмента в дружелюбной (персист/UI) форме. */
export interface PersistedToolCall {
  id: string;
  name: string;
  args: unknown;
}

/**
 * Дружелюбная запись транскрипта хода (то, что персистится в сессию и рендерится
 * в чате). Зеркалит SessionMessage (assistant|tool) без ts/via.
 */
export type TurnRecord =
  | { role: 'assistant'; content: string; toolCalls?: PersistedToolCall[] }
  | { role: 'tool'; name: string; toolCallId: string; result: unknown };

// Неудача, вернувшаяся штатным tool-result, а не исключением: наши тулы отвечают
// `{ ok: false, … }`, MCP-серверы — `{ isError: true, … }`. Для живого статуса чипа в UI
// (раньше любой tool-result считался успехом — чип зеленел и на отказе тула). Та же проверка
// у чипов из истории — ChatTranscript (renderer, отдельный проект — продублирована там).
function isFailedToolOutput(output: unknown): boolean {
  if (!output || typeof output !== 'object') return false;
  const o = output as { ok?: unknown; isError?: unknown };
  return o.ok === false || o.isError === true;
}

// Развернуть ToolResultOutput AI SDK в простой JSON для персиста. Ошибки AI SDK (тул бросил
// исключение, вызов недоступного тула, отмена Stop-ом) приходят типами
// error-text/error-json — их персистим в форме ошибок наших тулов `{ ok: false, error }`.
// Иначе после снятия обёртки в истории оставалась голая строка без признака ошибки, и чип
// в ChatTranscript (статус по `ok: false`) после хода перекрашивался из красного в зелёный.
// Модель при загрузке истории (reconstructModelMessages) видит тот же текст ошибки.
function unwrapToolOutput(output: unknown): unknown {
  if (output && typeof output === 'object' && 'type' in output && 'value' in output) {
    const { type, value } = output as { type: unknown; value: unknown };
    if (type === 'error-text' || type === 'error-json') return { ok: false, error: value };
    return value;
  }
  return output;
}

/**
 * Транскрипт хода: `response.messages` (ModelMessage) → дружелюбные TurnRecord.
 * assistant → текст + tool-вызовы; tool → по записи на каждый результат.
 */
export function toTurnRecords(responseMessages: ModelMessage[]): TurnRecord[] {
  const records: TurnRecord[] = [];
  for (const m of responseMessages) {
    if (m.role === 'assistant') {
      const am = m as AssistantModelMessage;
      let text = '';
      const toolCalls: PersistedToolCall[] = [];
      if (typeof am.content === 'string') {
        text = am.content;
      } else {
        for (const part of am.content) {
          if (part.type === 'text') text += part.text;
          else if (part.type === 'tool-call')
            toolCalls.push({ id: part.toolCallId, name: part.toolName, args: part.input });
        }
      }
      records.push({
        role: 'assistant',
        content: text,
        ...(toolCalls.length ? { toolCalls } : {}),
      });
    } else if (m.role === 'tool') {
      const tm = m as ToolModelMessage;
      for (const part of tm.content) {
        if (part.type === 'tool-result') {
          records.push({
            role: 'tool',
            name: part.toolName,
            toolCallId: part.toolCallId,
            result: unwrapToolOutput(part.output),
          });
        }
      }
    }
  }
  return records;
}

/** Минимальная форма персиста для реконструкции контекста (декаплинг от sessions). */
export type PersistedMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: PersistedToolCall[] }
  | { role: 'tool'; name: string; toolCallId: string; result: unknown };

/**
 * Реконструировать `ModelMessage[]` из персиста сессии (загрузка истории). Строит
 * валидные части AI SDK: assistant с tool-call'ами, tool с tool-result'ами —
 * чтобы провайдер принял восстановленный контекст без рассинхрона пар вызов/ответ.
 */
export function reconstructModelMessages(msgs: PersistedMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const m of msgs) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      if (m.toolCalls && m.toolCalls.length) {
        out.push({
          role: 'assistant',
          content: [
            ...(m.content ? [{ type: 'text' as const, text: m.content }] : []),
            ...m.toolCalls.map((tc) => ({
              type: 'tool-call' as const,
              toolCallId: tc.id,
              toolName: tc.name,
              input: tc.args,
            })),
          ],
        });
      } else {
        out.push({ role: 'assistant', content: m.content });
      }
    } else {
      out.push({
        role: 'tool',
        content: [
          {
            type: 'tool-result' as const,
            toolCallId: m.toolCallId,
            toolName: m.name,
            output: { type: 'json' as const, value: (m.result ?? null) as never },
          },
        ],
      });
    }
  }
  return out;
}
