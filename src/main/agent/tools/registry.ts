// Реестр объединяет встроенные инструменты и инструменты подключённых MCP-серверов.
// resolveAvailableTools задаёт доступный набор для текущего хода и системного промпта.
// buildToolSet оборачивает вызовы проверкой разрешений, отменой и таймаутом.

import { tool, jsonSchema, type ToolSet, type FlexibleSchema } from 'ai';
import { z } from 'zod';
import { AGENT_CONFIG as CFG } from '../config';

/** Тир риска инструмента — основа approval-политики. */
export type ToolRisk = 'safe' | 'sensitive' | 'dangerous';

/**
 * Контекст исполнения, передаваемый в execute вторым аргументом.
 * `signal` объединяет отмену хода (Stop/barge-in) и per-tool таймаут — долгий
 * инструмент обязан слушать его, чтобы прерываться. Инструменты, не умеющие
 * прерываться, второй аргумент просто игнорируют (таймаут тогда отвяжет ожидание,
 * но фоновая работа доедет — это худший случай, не блокирующий цикл).
 * `toolCallId` — id текущего вызова (нужен инструментам вроде take_screenshot,
 * чтобы скоррелировать побочный результат с шагом цикла).
 */
export interface ToolExecuteContext {
  signal: AbortSignal;
  toolCallId: string;
  /**
   * Провайдер текущего хода мультимодален (supportsVision). Нужно инструментам, которые
   * НЕ помечены `capability:'vision'` целиком, но имеют vision-ветку (clipboard_read:
   * картинка в буфере → vision-стэш только если есть кому смотреть).
   */
  vision: boolean;
}

/**
 * Для vision нужна мультимодальная модель, для speaker — включённое
 * распознавание говорящих. Скрываем недоступный инструмент вместе с инструкциями.
 * Инструменты без capability доступны любому провайдеру с function-calling.
 */
export type ToolCapability = 'vision' | 'speaker';

/** Дескриптор инструмента в реестре (input стёрт до unknown при хранении). */
export interface AgentTool {
  name: string;
  description: string;
  // Нативные инструменты несут zod-схему (через defineTool), MCP-инструменты — готовую
  // JSON-Schema, обёрнутую AI SDK. FlexibleSchema из `ai` покрывает оба
  // (zod | Schema | …) — ровно то, что принимает tool({ inputSchema }) в buildToolSet.
  inputSchema: FlexibleSchema;
  execute: (input: never, ctx: ToolExecuteContext) => Promise<unknown> | unknown;
  risk: ToolRisk;
  capability?: ToolCapability;
  /** Короткая фраза для чипа/озвучки («Opening the link»). */
  speakLabel?: string;
  /** Таймаут execute (мс), переопределяет дефолт CFG.tools.executeTimeoutMs. */
  timeoutMs?: number;
  /**
   * Проговаривание действия: в схему тула дошивается опциональный параметр
   * `voice_note` — короткая фраза «что я делаю» на языке диалога, которую модель заполняет
   * в самом вызове. Оркестратор озвучивает её ДО исполнения, ЕСЛИ модель не проговорила
   * преамбулу текстом сама (детерминированный гейт против дубля — в streamReply). Перед
   * реальным execute (и approval-гейтом) параметр вырезается — тул его не видит.
   * Параметр увеличивает каждый запрос к модели, поэтому включаем его для
   * долгих операций, например поиска по содержимому файлов. У list_scheduled
   * фраза заполняет паузу до следующего ответа модели.
   */
  voiceNote?: boolean;
}

/**
 * Хелпер определения инструмента с выводом типа input из zod-схемы на месте
 * объявления. В реестре тип стирается (Map<string, AgentTool>), но автор пишет
 * execute типобезопасно относительно своей схемы.
 */
export function defineTool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  inputSchema: S;
  execute: (input: z.infer<S>, ctx: ToolExecuteContext) => Promise<unknown> | unknown;
  risk: ToolRisk;
  capability?: ToolCapability;
  speakLabel?: string;
  timeoutMs?: number;
  voiceNote?: boolean;
}): AgentTool {
  return def as unknown as AgentTool;
}

// ------------------------------------------------------ voice_note

/** Имя дошиваемого параметра проговаривания (его же читает оркестратор из args вызова). */
export const VOICE_NOTE_PARAM = 'voice_note';

// Параметр необязательный. Иначе пропуск фразы ломает весь вызов инструмента.
// Просим не включать в неё начало ответа, иначе в звуке оно повторится дважды,
// хотя в истории видна только текстовая часть.
const VOICE_NOTE_DESCRIPTION =
  'A short filler phrase in the language of the current conversation, spoken aloud to the ' +
  'user while this action runs (e.g. "Let me check", "One moment"). A few words about what ' +
  'you are doing — NOT the beginning of your answer. It is already spoken aloud, so your ' +
  'message after the tool result must not repeat or rephrase it. Always provide it.';

/**
 * Дошить параметр `voice_note` в схему тула. Две ветки по природе схемы:
 * нативные тулы несут zod-объект → `.extend()` (сохраняет их валидацию/дефолты);
 * MCP-тулы несут Schema-объект AI SDK (внутри сырая JSON Schema) → мерж property
 * и пересборка через `jsonSchema()` (у MCP входной валидации и не было — сервер
 * валидирует сам). Незнакомая форма схемы → возвращаем как есть (тул остаётся
 * рабочим, просто без фразы — тихий фолбэк).
 */
function withVoiceNoteParam(schema: FlexibleSchema): FlexibleSchema {
  if (schema instanceof z.ZodObject) {
    return schema.extend({
      [VOICE_NOTE_PARAM]: z.string().optional().describe(VOICE_NOTE_DESCRIPTION),
    });
  }
  const raw =
    schema != null && typeof schema === 'object' && 'jsonSchema' in schema
      ? (schema as { jsonSchema: unknown }).jsonSchema
      : null;
  if (raw != null && typeof raw === 'object' && (raw as { type?: unknown }).type === 'object') {
    const obj = raw as Record<string, unknown>;
    return jsonSchema({
      ...obj,
      properties: {
        ...(obj.properties as Record<string, unknown> | undefined),
        [VOICE_NOTE_PARAM]: { type: 'string', description: VOICE_NOTE_DESCRIPTION },
      },
    });
  }
  return schema;
}

/** Вырезать `voice_note` из input перед approval/исполнением (тул параметра не видит). */
function stripVoiceNote(input: unknown): unknown {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) return input;
  if (!(VOICE_NOTE_PARAM in input)) return input;
  const rest = { ...(input as Record<string, unknown>) };
  delete rest[VOICE_NOTE_PARAM];
  return rest;
}

const registry = new Map<string, AgentTool>();

/** Зарегистрировать инструмент (идемпотентно по имени — повтор перетирает). */
export function registerTool(t: AgentTool): void {
  registry.set(t.name, t);
}

/**
 * Снять инструмент из реестра по имени (отключение MCP-сервера/рефреш
 * набора). Нативные тулы регистрируются один раз и не снимаются; это для динамических
 * (MCP) источников.
 */
export function unregisterTool(name: string): void {
  registry.delete(name);
}

/**
 * Снять все инструменты с заданным префиксом имени: тулы одного MCP-сервера
 * живут под префиксом `serverId__`, поэтому отключение сервера снимает их одним вызовом.
 */
export function unregisterToolsByPrefix(prefix: string): void {
  for (const name of registry.keys()) {
    if (name.startsWith(prefix)) registry.delete(name);
  }
}

/** Достать дескриптор по имени (для метаданных: speakLabel/risk при эмите событий). */
export function getTool(name: string): AgentTool | undefined {
  return registry.get(name);
}

// Напоминание «заметка уже прозвучала» в самом результате тула:
// описание параметра voice_note стоит в начале запроса, далеко от места генерации ответа, и модели
// «через раз» повторяли заметку текстом после результата. Результат тула — последнее, что модель
// читает перед продолжением. Форма результата сохраняется: MCP-блоки контента — ещё один текстовый
// блок, строка — абзац в конце, объект — отдельное поле.
const SPOKEN_NOTE_FIELD = 'voice_note_spoken';

function spokenNoteReminder(note: string): string {
  return (
    `You already said this aloud before the tool ran: «${note}». ` +
    'Do not repeat or rephrase it — continue with the answer.'
  );
}

function withSpokenNote(result: unknown, note: string): unknown {
  const text = spokenNoteReminder(note);
  if (typeof result === 'string') return `${result}\n\n${text}`;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const obj = result as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      return { ...obj, content: [...obj.content, { type: 'text', text }] };
    }
    return { ...obj, [SPOKEN_NOTE_FIELD]: text };
  }
  return { result, [SPOKEN_NOTE_FIELD]: text };
}

/**
 * Запрос на approval перед исполнением инструмента. Оркестратор
 * реализует гейт: оценивает политику, при необходимости поднимает модалку и ждёт
 * решение. Возвращает `allow` (выполнять) или `deny` (вернуть «отказано» модели).
 */
export type ApproveFn = (req: {
  tool: AgentTool;
  args: unknown;
  toolCallId: string;
}) => Promise<'allow' | 'deny'>;

/**
 * Условия доступности инструментов хода. Доступность — ПЕРЕСЕЧЕНИЕ всех условий:
 * ручная настройка пользователя может только сузить набор, но не расширить его сверх
 * способностей модели и включённых фич.
 */
export interface ToolAvailabilityContext {
  /** Активный LLM умеет function calling. Нет — инструментов нет вовсе (и MCP тоже). */
  tools: boolean;
  /** Активный LLM мультимодален — условие для capability 'vision'. */
  vision: boolean;
  /** Распознавание говорящих включено — условие для capability 'speaker'. */
  speaker: boolean;
  /**
   * Ручная настройка Settings → Tools: false — тул выключен пользователем. Для тулов вне
   * страницы (MCP, speaker) всегда true. Колбэком, а не импортом: настройки читают каталог
   * native/index.ts, который сам импортирует реестр (иначе цикл).
   */
  userAllows: (name: string) => boolean;
}

/**
 * ЕДИНАЯ функция доступности: имена инструментов из реестра (встроенных и MCP),
 * доступных в этом ходе. Её результат — единственный источник и для набора тулов
 * (buildToolSet), и для сегментов системного промпта (buildSystemPrompt), и для заметок вне
 * промпта; своих условий у потребителей нет.
 */
export function resolveAvailableTools(ctx: ToolAvailabilityContext): Set<string> {
  const out = new Set<string>();
  if (!ctx.tools) return out;
  for (const t of registry.values()) {
    if (t.capability === 'vision' && !ctx.vision) continue;
    if (t.capability === 'speaker' && !ctx.speaker) continue;
    if (!ctx.userAllows(t.name)) continue;
    out.add(t.name);
  }
  return out;
}

export interface BuildToolSetOptions {
  /** Доступные в ходе инструменты (resolveAvailableTools) — остальные из реестра пропускаем. */
  available: ReadonlySet<string>;
  /**
   * Провайдер мультимодален — уходит инструментам в ctx.vision: у части тулов есть
   * vision-ветка без capability 'vision' целиком (clipboard_read).
   */
  vision: boolean;
  /**
   * Гейт подтверждений: вызывается ПЕРЕД реальным execute. При `deny` инструмент
   * не выполняется — модели возвращается отказ (цикл продолжается). Без него
   * (undefined) инструменты выполняются напрямую.
   */
  approve?: ApproveFn;
  /**
   * Прозвучала ли вслух заметка voice_note этого вызова: хук оркестратора (гейт в streamReply
   * запоминает id вызова → текст заметки). Если да — к результату тула дописывается напоминание
   * «уже сказано вслух, не повторяй» (withSpokenNote). Нет хука/записи ⇒ результат как есть.
   */
  spokenNote?: (toolCallId: string) => string | undefined;
}

// Сентинел: гейт сработал (таймаут ИЛИ отмена хода) раньше завершения execute.
const ABORTED = Symbol('tool-aborted');

/**
 * Исполнить инструмент с защитой от зависания: per-tool таймаут +
 * проброс комбинированного сигнала отмены. Комбинируем сигнал хода (Stop/barge-in/
 * watchdog, приходит в `execOpts.abortSignal` от AI SDK) и таймаут в один
 * `AbortController` — его и отдаём инструменту через `ctx.signal`.
 *
 * КЛЮЧЕВОЕ: AI SDK (executeToolCall) просто `await`-ит наш execute и сам по
 * abortSignal его НЕ прерывает. Поэтому «непослушный» инструмент (не слушающий
 * сигнал) иначе держал бы весь стрим, а Stop/watchdog не разблокировали бы ход.
 * Решение — гонка execute против ГЕЙТА, который сеттлится сразу при abort, не
 * дожидаясь самого execute:
 *   - таймаут        → возврат tool-result-ошибки `{ok:false,error:'timeout'}`
 *                      (цикл продолжается, AI SDK дошьёт результат и пойдёт дальше);
 *   - отмена хода     → throw (AI SDK свернёт шаг как tool-error; ход всё равно
 *                      отменяется оркестратором, результат отбрасывается).
 * Фоновая работа «непослушного» инструмента может доехать впустую — но стрим уже
 * разблокирован.
 */
async function executeWithGuards(
  t: AgentTool,
  input: unknown,
  turnSignal: AbortSignal | undefined,
  toolCallId: string,
  vision: boolean,
): Promise<unknown> {
  const timeoutMs = t.timeoutMs ?? CFG.tools.executeTimeoutMs;
  const ac = new AbortController();
  let timedOut = false;

  const onTurnAbort = (): void => ac.abort();
  if (turnSignal) {
    if (turnSignal.aborted) ac.abort();
    else turnSignal.addEventListener('abort', onTurnAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, timeoutMs);

  // Гейт сеттлится при первом же abort (таймаут или отмена хода), НЕ дожидаясь execute.
  const gate = new Promise<typeof ABORTED>((resolve) => {
    if (ac.signal.aborted) resolve(ABORTED);
    else ac.signal.addEventListener('abort', () => resolve(ABORTED), { once: true });
  });

  // execute может зареджектиться ПОЗЖЕ гейта (инструмент, слушающий сигнал, упадёт
  // после таймаута) — гасим «висящую» rejection, чтобы не было unhandledRejection.
  const execPromise = Promise.resolve(
    t.execute(input as never, { signal: ac.signal, toolCallId, vision }),
  );
  execPromise.catch(() => undefined);

  try {
    const result = await Promise.race([execPromise, gate]);
    if (result === ABORTED) {
      if (timedOut) {
        console.warn(`[Agent][tool] ${t.name} timed out after ${timeoutMs}ms`);
        return { ok: false, error: 'timeout' };
      }
      throw new Error('Tool execution aborted');
    }
    return result;
  } finally {
    clearTimeout(timer);
    turnSignal?.removeEventListener('abort', onTurnAbort);
  }
}

/**
 * Собрать `ToolSet` AI SDK из реестра для текущего хода. Берёт только доступные тулы
 * (`opts.available` — resolveAvailableTools). execute оборачивается
 * approval-гейтом + защитой от зависания (таймаут/abort):
 * перед реальным вызовом спрашиваем
 * `approve` (при `deny` возвращаем отказ, не выполняя инструмент), затем исполняем
 * через executeWithGuards. id берём из `toolCallId` (даёт AI SDK во втором аргументе
 * execute) — коррелирует с чипом tool-call в UI; `abortSignal` оттуда же — сигнал
 * отмены хода.
 */
export function buildToolSet(opts: BuildToolSetOptions): ToolSet {
  const set: ToolSet = {};
  for (const t of registry.values()) {
    if (!opts.available.has(t.name)) continue;
    set[t.name] = tool({
      description: t.description,
      // voiced-тулы получают схему с дошитым параметром voice_note.
      inputSchema: t.voiceNote ? withVoiceNoteParam(t.inputSchema) : t.inputSchema,
      execute: async (input, execOpts) => {
        // voice_note — служебный параметр озвучки: вырезаем ДО approval-гейта (модалка
        // и allowlist видят чистые args) и до реального execute (тул его не знает).
        const cleanInput = t.voiceNote ? stripVoiceNote(input) : input;
        // Озвученная заметка этого вызова → напоминание в результате (отказ и таймаут — тоже:
        // пользователь её уже слышал). Спрашиваем ПОСЛЕ исполнения: к этому моменту гейт
        // оркестратора уже отработал событие tool-call.
        const remind = (result: unknown): unknown => {
          const note = t.voiceNote ? opts.spokenNote?.(execOpts.toolCallId) : undefined;
          return note ? withSpokenNote(result, note) : result;
        };
        if (opts.approve) {
          const decision = await opts.approve({
            tool: t,
            args: cleanInput,
            toolCallId: execOpts.toolCallId,
          });
          if (decision === 'deny') {
            return remind({ ok: false, error: 'Denied by user' });
          }
        }
        const result = await executeWithGuards(
          t,
          cleanInput,
          execOpts.abortSignal,
          execOpts.toolCallId,
          opts.vision,
        );
        return remind(result);
      },
    });
  }
  return set;
}
