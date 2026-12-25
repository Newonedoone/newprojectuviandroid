import type { BodyBlock } from '../../../preload/openani';
import type { SpeechPosition } from '../../../preload/speech-audio';

const FPS = 30;
const WINDOW = 12;
const RISE = 0.5;
const TAIL = 22 / FPS;

// Только локальная шкала вывода. При потере поз отдаём управление System 1.
// Обычный старт не ждёт второго блока. Для возврата посреди речи нужен
// непрерывный запас на весь плавный вход, иначе будут видны одиночные взмахи.
export class BodyPlayback {
  private blocks: BodyBlock[] = [];
  private active?: BodyBlock;
  next?: BodyBlock;
  private previous = 0;
  private phase = 0;

  get weight(): number {
    return this.phase * this.phase * (3 - 2 * this.phase);
  }

  // Доступ к уже принятым соседним отсчётам без повторного продвижения
  // часов или огибающей. При разрыве read() сбрасывает active.
  blockAt(frame: number): BodyBlock | undefined {
    const active = this.active;
    if (!active) return;
    return this.blocks.find(
      (b) => b.first <= frame && frame < b.first + WINDOW && matches(b, active),
    );
  }

  push(block: BodyBlock | null): void {
    const last = this.blocks.at(-1);
    if (!block || (last && !matches(last, block))) {
      this.blocks.length = 0;
      this.reset();
    }
    if (!block) return;
    this.blocks.push(block);
    if (this.blocks.length > 4) this.blocks.shift();
  }

  private reset(): void {
    this.active = this.next = undefined;
    this.phase = 0;
  }

  read(time: SpeechPosition | null): BodyBlock | undefined {
    if (!time || !time.running || time.position >= time.duration + TAIL) {
      this.reset();
      return;
    }
    const frame = time.position * FPS;
    let index = -1;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (matches(b, time) && b.first <= frame && frame < b.first + WINDOW) {
        index = i;
        break;
      }
    }
    if (index < 0) {
      this.reset();
      return;
    }
    const block = this.blocks[index];
    const next = this.blocks[index + 1];
    const connected = next?.first === block.first + WINDOW;
    const left = (block.first + WINDOW - frame) / FPS;
    const ahead = Math.min(left + (connected ? WINDOW / FPS : 0), time.duration - time.position);

    if (this.active && this.active !== block && this.active.first + WINDOW !== block.first)
      this.reset();
    if (!this.active) {
      if (time.position >= time.duration) return;
      const initial = block.first === 0 && time.position <= 0.2;
      if (!initial && ahead < RISE) return;
      this.previous = time.position;
    }

    // Позы ещё действуют до конца блока. Ранний сброс веса дал бы
    // ложное движение вниз, если продолжение придёт к самому стыку.
    // Реальный разрыв сглаживает GestureLayer от последней видимой позы.
    const delta = Math.max(0, time.position - this.previous);
    // Одна фаза и на входе, и на выходе. После звука не доводим
    // незаконченный короткий жест до полного размаха.
    const tail = Math.max(0, time.position - time.duration);
    const rise = Math.max(0, delta - tail);
    this.phase = Math.min(1 - tail / TAIL, this.phase + rise / RISE);
    this.previous = time.position;
    this.active = block;
    this.next = connected ? next : undefined;
    return block;
  }
}

function matches(a: BodyBlock, b: Pick<BodyBlock, 'turnId' | 'playEpoch' | 'segment'>): boolean {
  return a.turnId === b.turnId && a.playEpoch === b.playEpoch && a.segment === b.segment;
}
