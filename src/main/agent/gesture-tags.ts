// ============================================
// GESTURE TAGS — жест аватара тегом в тексте ответа
// ============================================
// Тег в ответе позволяет запустить жест без дополнительного шага LLM.
// Оркестратор убирает его до показа текста, озвучивания, записи в историю
// и отправки в мессенджер. Так приветствие не дублируется через voice_note.
//
// По умолчанию описание wave не предлагает модели вставлять [wave]. Жест
// вызывается по просьбе пользователя. Для нового тега нужны запись в
// GESTURE_TAGS и инструкция в описании соответствующего инструмента.

import { randomUUID } from 'node:crypto';
import type { ModelMessage } from 'ai';
import { getTool } from './tools/registry';

/**
 * Тег → тул анимационного пака в реестре. Имя — формат mcpToolName (tools/mcp.ts):
 * `<id коннектора>__<тул сервера>`; строкой, а не импортом, чтобы не тянуть MCP-слой в граф
 * импорта оркестратора. Тул не зарегистрирован (пак выключен) ⇒ жеста нет, молча.
 */
const GESTURE_TAGS = new Map<string, string>([['wave', 'uvi-motions__play_animation_wave']]);

// Самый длинный возможный хвост «[имя» — дальше это точно не тег.
const MAX_HELD = 1 + Math.max(...[...GESTURE_TAGS.keys()].map((k) => k.length));
// Тег в любом месте текста + один пробел перед ним (не оставлять двойных пробелов).
const TAG_RE = new RegExp(`\\s?\\[(${[...GESTURE_TAGS.keys()].join('|')})\\]`, 'gi');

/**
 * Стриминговый срез тегов: тег может прийти разрезанным границами дельт, поэтому копим хвост
 * от '[' до ']' (не длиннее самого длинного тега) и решаем: известный тег — вырезаем и
 * сообщаем onTag, иначе отдаём как обычный текст ([1], markdown-ссылки). Тег в начале
 * ответа забирает за собой пробелы. flush() — конец стрима (недосказанный хвост — текст).
 */
export class GestureTagFilter {
  private held = '';
  private started = false; // наружу уже ушёл непробельный текст
  private trimLead = false; // тег стоял в начале ответа — съесть пробелы за ним

  constructor(private readonly onTag: (tag: string) => void) {}

  feed(delta: string): string {
    if (!this.held && !delta.includes('[')) return this.pass(delta);
    let out = '';
    for (const ch of delta) {
      if (!this.held) {
        if (ch === '[') this.held = ch;
        else out += this.pass(ch);
        continue;
      }
      this.held += ch;
      if (ch === ']') {
        const tag = this.held.slice(1, -1).toLowerCase();
        if (GESTURE_TAGS.has(tag)) {
          this.onTag(tag);
          if (!this.started) this.trimLead = true;
        } else {
          out += this.pass(this.held);
        }
        this.held = '';
      } else if (this.held.length > MAX_HELD || !/[a-z_]/i.test(ch)) {
        out += this.pass(this.held);
        this.held = '';
      }
    }
    return out;
  }

  flush(): string {
    const out = this.pass(this.held);
    this.held = '';
    return out;
  }

  private pass(text: string): string {
    let s = text;
    if (this.trimLead) {
      s = s.replace(/^\s+/, '');
      if (!s) return '';
      this.trimLead = false;
    }
    if (/\S/.test(s)) this.started = true;
    return s;
  }
}

/** Вырезать теги из готового текста (блокирующий путь, финальная нормализация хода). */
export function stripGestureTags(text: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  const out = text.replace(TAG_RE, (_m, tag: string) => {
    tags.push(tag.toLowerCase());
    return '';
  });
  return { text: tags.length ? out.replace(/^\s+/, '') : out, tags };
}

/** Вырезать теги из транскрипта хода (все assistant-сообщения: контекст и персист). */
export function stripGestureTagsInResponse(messages: ModelMessage[]): void {
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    if (typeof m.content === 'string') {
      m.content = stripGestureTags(m.content).text;
      continue;
    }
    for (const part of m.content) {
      if (part.type === 'text') part.text = stripGestureTags(part.text).text;
    }
  }
}

/**
 * Жест хода. Тег взводит, момент запуска выбирает путь ответа: голосовой — первый аудио-чанк
 * (синхронно с голосом при любом TTS), текстовый — сразу (вместе с первыми словами). Один
 * жест на ход. Выключен (enabled=false) у ходов мессенджеров/API: тег там только вырезается —
 * пишущий не смотрит на экран, аватар на десктопе не машет.
 */
export class TurnGesture {
  private pending: string | null = null;
  private played = false;
  private live = false; // момент запуска наступил — взведённый играть сразу

  constructor(private readonly enabled: boolean) {}

  /** Тег распознан в ответе. */
  arm(tag: string): void {
    if (!this.enabled || this.played) return;
    if (!this.pending) this.pending = tag; // первый тег хода выигрывает
    if (this.live) this.fire();
  }

  /** Момент запуска: первый звук хода, текстовый ход или ход без звука. */
  go(): void {
    this.live = true;
    this.fire();
  }

  /** Отмена хода / смена пути ответа — взведённый жест не играть. */
  reset(): void {
    this.pending = null;
    this.live = false;
  }

  private fire(): void {
    if (!this.pending || this.played) return;
    const tag = this.pending;
    this.pending = null;
    this.played = true;
    playGesture(tag);
  }
}

// Запустить тул пака напрямую (без LLM и approval: вызов инициирует не модель, а тег; тулы
// анимационных паков — risk 'safe'). Fire-and-forget: ход не ждёт ack движка. Аватар не на
// экране — тул вернёт ok:false, это только лог. Вызов отложен в микрозадачу и целиком под
// catch: жест зовут изнутри колбэков стрима (дельты, первый аудио-чанк) — никакая ошибка
// тула, даже синхронная, не должна долететь до пайплайна ответа.
function playGesture(tag: string): void {
  const name = GESTURE_TAGS.get(tag);
  const tool = name ? getTool(name) : undefined;
  if (!tool) return;
  void Promise.resolve()
    .then(() =>
      tool.execute({} as never, {
        signal: AbortSignal.timeout(15_000),
        toolCallId: `gesture-${randomUUID()}`,
        vision: false,
      }),
    )
    .then((res) => console.log(`[Agent] gesture [${tag}]:`, JSON.stringify(res)))
    .catch((e) => console.warn(`[Agent] gesture [${tag}] failed:`, e));
}
