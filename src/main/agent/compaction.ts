// ============================================
// COMPACTION — сжатие контекста сессии
// ============================================
// Когда рабочий контекст оркестратора (this.messages) разрастается, компакция
// сворачивает старый пласт диалога в краткое СТРУКТУРИРОВАННОЕ резюме и продолжает
// с него. Запись type:"summary" в .jsonl задаёт границу по позиции. Здесь — оценка
// размера, рендер транскрипта для суммаризатора и инструкция суммаризации. Сам
// LLM-вызов — в loop.ts (единая точка встречи нашей модели с AI SDK); запуск,
// замена messages и эмит чекпойнта — в orchestrator.ts.
//
// Зафиксированные решения:
//   - размер оцениваем эвристикой символы/4 (usage.inputTokens ненадёжен у части
//     локальных OpenAI-совместимых провайдеров — llama.cpp/LM Studio);
//   - формат резюме — структурированное состояние (секции), надёжнее прозы для
//     агента с инструментами (модель меньше «теряет нить»);
//   - «сворачиваем всё»: дословный хвост после чекпойнта не держим (позиционная
//     граница остаётся чистой, файл append-only без дублей), а свежесть диалога
//     несём в самом резюме (секция Recent thread).

import type { ModelMessage } from 'ai';

/** Приблизительное число символов на токен. */
const CHARS_PER_TOKEN = 4;

/**
 * Фикс-оценка ОДНОЙ картинки в контексте (фото из мессенджеров): image/file-части
 * нельзя считать длиной base64 (мегабайты символов ≠ токены провайдера — одна фотка ложно
 * пробивала бы порог компакции), берём типичную стоимость downscaled-изображения (~1568px)
 * у мультимодальных моделей.
 */
const IMAGE_TOKENS_ESTIMATE = 1000;

/** Потолок длины рендера ОДНОГО сообщения в транскрипте (против блобов tool-результатов). */
const PER_MESSAGE_RENDER_CAP = 2000;

// Контент-часть ModelMessage в свободной форме: разворачиваем сами, не завязываясь
// на дискриминированные юнионы AI SDK (их формы могут меняться между версиями).
type LoosePart = { type: string; [k: string]: unknown };

function partsOf(content: unknown): LoosePart[] {
  return Array.isArray(content) ? (content as LoosePart[]) : [];
}

/** Собрать текст из контента сообщения (строка как есть; массив — только text-части). */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  let text = '';
  for (const part of partsOf(content)) {
    if (part.type === 'text' && typeof part.text === 'string') text += part.text;
  }
  return text;
}

/** Усечь строку до n символов (с многоточием). */
function cap(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** Безопасный JSON.stringify с усечением (для аргументов/результатов инструментов). */
function safeJson(value: unknown, n: number): string {
  let s: string;
  try {
    s = JSON.stringify(value) ?? '';
  } catch {
    s = String(value);
  }
  return cap(s, n);
}

// Развернуть ToolResultOutput AI SDK ({type,value}) в простой результат (как в loop.ts).
function unwrapOutput(output: unknown): unknown {
  if (output && typeof output === 'object' && 'type' in output && 'value' in output) {
    return (output as { value: unknown }).value;
  }
  return output;
}

/**
 * Оценка размера рабочего контекста (символы/4). Считаем по content всех сообщений
 * (роль/служебные ключи не важны для грубой оценки); image/file-части — фикс-оценкой
 * IMAGE_TOKENS_ESTIMATE, не длиной base64. Возвращает приблизительное число токенов.
 */
export function estimateContextTokens(messages: ModelMessage[]): number {
  let chars = 0;
  let images = 0;
  for (const m of messages) {
    const parts = partsOf(m.content);
    if (parts.length > 0) {
      for (const part of parts) {
        if (part.type === 'file' || part.type === 'image') {
          images++;
          continue;
        }
        try {
          chars += JSON.stringify(part)?.length ?? 0;
        } catch {
          /* нестандартная часть — пропускаем в оценке */
        }
      }
      continue;
    }
    try {
      chars += JSON.stringify(m.content)?.length ?? 0;
    } catch {
      /* нестандартный контент — пропускаем в оценке */
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + images * IMAGE_TOKENS_ESTIMATE;
}

/**
 * Рендер диалога в плоский текстовый транскрипт для суммаризатора. Транскрипт
 * надёжнее, чем сырые tool-сообщения как messages (часть провайдеров капризна к
 * историческим tool-частям без объявленных tools) и провайдер-агностичен. system-
 * сообщения пропускаем (это не диалог).
 */
export function renderTranscript(convo: ModelMessage[]): string {
  const lines: string[] = [];
  for (const m of convo) {
    if (m.role === 'user') {
      lines.push(`User: ${cap(textOf(m.content), PER_MESSAGE_RENDER_CAP)}`);
    } else if (m.role === 'assistant') {
      const text = textOf(m.content);
      if (text.trim()) lines.push(`Assistant: ${cap(text, PER_MESSAGE_RENDER_CAP)}`);
      for (const part of partsOf(m.content)) {
        if (part.type === 'tool-call') {
          lines.push(`Assistant used tool ${String(part.toolName)}(${safeJson(part.input, 300)})`);
        }
      }
    } else if (m.role === 'tool') {
      for (const part of partsOf(m.content)) {
        if (part.type === 'tool-result') {
          lines.push(
            `Tool ${String(part.toolName)} returned: ${safeJson(unwrapOutput(part.output), 500)}`,
          );
        }
      }
    }
    // role === 'system' — не часть диалога, пропускаем
  }
  return lines.join('\n');
}

/**
 * Инструкция суммаризатору: структурированное резюме на языке диалога. При rolling-
 * компакции (повторной) дописываем предыдущее резюме, чтобы свернуть его вместе с
 * новым транскриптом (не теряя ещё актуальные факты).
 */
export function buildCompactionInstruction(prevSummary: string | null): string {
  let instruction =
    'You are compacting a long conversation between a user and their personal voice AI companion, ' +
    'to free up context while preserving everything important. Read the conversation transcript and ' +
    'produce a concise STRUCTURED summary the assistant can rely on to continue seamlessly. ' +
    'Write it in the same language the user and assistant use in the conversation. ' +
    'Use these sections (omit a section if it has nothing):\n' +
    '## Context\nWhat the conversation is about and the user’s current goal.\n' +
    '## About the user\nDurable facts the user revealed (name, preferences, situation) — only what matters going forward.\n' +
    '## Decisions & actions\nWhat was decided and what the assistant did (tools used, files changed, reminders set, etc.).\n' +
    '## Open items\nUnresolved questions, pending tasks, things the user asked to come back to.\n' +
    '## Recent thread\nThe most recent topic in a bit more detail, so the immediate thread is not lost.\n' +
    'Be faithful and specific (keep names, numbers, file paths); do not invent anything; ' +
    'do not add any commentary outside the summary.';
  if (prevSummary) {
    instruction +=
      '\n\nThis conversation was already compacted once. Here is the previous summary — fold it ' +
      'together with the new transcript into a single updated summary, keeping still-relevant facts ' +
      'from it:\n\n' +
      prevSummary;
  }
  return instruction;
}

// ------------------------------------------------- отложенный запуск
// Инструмент compact_conversation не может сжать контекст на месте (нельзя мутировать
// messages посреди streamText) — он лишь ставит флаг, а реальную компакцию делает
// оркестратор в КОНЦЕ хода. Модуль-«почтовый ящик» (по образцу reminder-handler):
// тул кладёт запрос, оркестратор снимает его между ходами.
let pendingCompaction = false;

/** Запросить компакцию в конце текущего хода (зовёт инструмент compact_conversation). */
export function requestCompaction(): void {
  pendingCompaction = true;
}

/** Снять и вернуть флаг отложенной компакции (зовёт оркестратор в конце хода). */
export function consumeCompactionRequest(): boolean {
  const v = pendingCompaction;
  pendingCompaction = false;
  return v;
}

/**
 * После превышения порога просим модель один раз предложить сжать диалог.
 * Заметка действует один ход. Мягкое предложение модель часто пропускала,
 * поэтому явно просим добавить короткий вопрос. Интервал повторов задаёт rearmTurns.
 * По прямой просьбе пользователя модель может вызвать доступный инструмент
 * compact_conversation и до достижения порога.
 */
export const COMPACTION_SUGGESTION_NOTE =
  'System note (do not read this note aloud or mention that it exists): our conversation has ' +
  'grown long. In your reply this turn — after dealing with whatever the user just said — add one ' +
  'short sentence letting them know the conversation is getting long and asking whether you should ' +
  'sum it up and compact the context to keep things fast. Do NOT compact yet: only call the ' +
  'compact_conversation tool if the user agrees.';
