import type { SpeechEvent } from '../speech/feed';
import { SpeechSamples } from '../speech/samples';
import { CONTEXT, HOP, WINDOW, segment, type Segment } from './audio';

type Samples = Extract<SpeechEvent, { type: 'samples' }>;

// До начала вывода можно получить весь ответ. Верхний предел такой же, как
// в SpeechFeed. Сыгранный PCM длинного ответа вытесняем целыми кадрами.
const LIMIT = 60 * 24000;
const KEEP = 3 * 24000;
class BufferFull extends Error {}

export function windowReady(
  first: number,
  available: number,
  final: boolean,
  untilMs: number,
): boolean {
  const count = available - first * HOP;
  return (
    count > 0 && (final || count >= CONTEXT || (first > 0 && count >= WINDOW && untilMs <= 120))
  );
}

export class Source {
  first = 0;
  final = false;
  startMs?: number;
  running = true;
  duration = 0;
  private converter = new SpeechSamples(24000);
  private buffer = new Float32Array(2 * 24000);
  private offset = 0;
  length = 0;

  constructor(
    readonly turnId: number,
    readonly segment: number,
  ) {}

  append(block: Float32Array): void {
    const size = this.length - this.offset + block.length;
    if (size > LIMIT) throw new BufferFull('OpenANI audio queue full');
    if (size > this.buffer.length) {
      const next = new Float32Array(Math.min(LIMIT, Math.max(size, this.buffer.length * 2)));
      next.set(this.buffer);
      this.buffer = next;
    }
    this.buffer.set(block, this.length - this.offset);
    this.length += block.length;
  }

  push(event: Samples): void {
    this.append(this.converter.push(event.samples, event.rate));
  }

  finish(): void {
    this.append(this.converter.finish());
    this.final = true;
  }

  context(): Segment {
    const drop = Math.min(this.first * HOP, this.length) - this.offset - KEEP;
    if (drop >= 24000) {
      const n = Math.floor(drop / HOP) * HOP;
      this.buffer.copyWithin(0, n, this.length - this.offset);
      this.offset += n;
    }
    return segment(
      this.offset / HOP,
      this.buffer.subarray(0, this.length - this.offset),
      this.final,
    );
  }
}

// Первый PCM разрешено считать до появления плана из Home. Внутри хода
// до подтверждения стыка придерживаем только те порции, которые могут
// оказаться началом другого сегмента. WAV/MP3 всегда следуют после plan.
export class SpeechStream {
  source?: Source;
  private droppedTurn?: number;
  private planned = -1;
  private firstAt = 0;

  // При первом крупном PCM рендерер может ещё поднимать AudioContext.
  // Приём и пересчёт PCM идут сразу. Уступаем CPU только перед первой
  // тяжёлой операцией, максимум на 65 мс от первой порции. Если звук уже
  // поставлен в очередь, резерв не нужен. Таймер не зависит от ответа Home.
  startupBudget(now: number): number {
    return this.planned < 0 ? Math.max(0, this.firstAt + 65 - now) : 0;
  }

  private waiting: Samples[] = [];
  private earlyUntil = -1;

  receive(event: SpeechEvent, now: number): void {
    if (event.type === 'cancel') {
      this.reset();
      return;
    }
    if (event.turnId === this.droppedTurn) return;
    try {
      this.append(event, now);
    } catch (error) {
      if (!(error instanceof BufferFull)) throw error;
      // Пропуск посреди PCM портит привязку всех следующих отсчётов.
      // Сбрасываем только этот вход, прогретая модель остаётся доступной.
      this.reset();
      this.droppedTurn = event.turnId;
      console.warn('[OpenANI] Audio buffer full, skipping gestures for this turn');
    }
  }

  private reset(): void {
    this.source = this.droppedTurn = undefined;
    this.planned = this.earlyUntil = -1;
    this.waiting = [];
  }

  private append(event: SpeechEvent, now: number): void {
    if (!this.source) {
      this.source = new Source(event.turnId, 0);
      this.firstAt = now;
    }
    const s = this.source;
    switch (event.type) {
      case 'samples':
        if (event.index <= this.planned || !event.index) s.push(event);
        else {
          if (this.waiting.length >= 512) throw new BufferFull('Missing audio plans');
          // Не ждём обратного IPC перед первым окном, пока начало ещё
          // впереди. Удерживаем ссылки до plan на случай реального разрыва.
          const early = !s.first && (s.startMs === undefined || now < s.startMs);
          if (early || event.index === this.earlyUntil) {
            s.push(event);
            this.earlyUntil = event.index;
          }
          this.waiting.push(event);
        }
        break;
      case 'plan':
        this.planned = event.index;
        if (event.segment !== s.segment) {
          this.source = new Source(event.turnId, event.segment);
          this.earlyUntil = -1;
        }
        while (this.waiting.length && this.waiting[0].index <= event.index) {
          const block = this.waiting.shift()!;
          if (block.index > this.earlyUntil) this.source.push(block);
        }
        break;
      case 'position':
        if (event.segment === s.segment) {
          s.startMs = now - event.position * 1000;
          s.running = event.running;
          s.duration = event.duration;
        }
        break;
      case 'end':
        s.finish();
        break;
    }
  }
}
