import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { BodyBlock, BodyFailure } from '../../preload/openani';
import type { SpeechPosition } from '../../preload/speech-audio';
import { speechFeed, type SpeechEvent } from '../speech/feed';
import { HOP } from './audio';
import type { Request, Response } from './child';
import type { WindowResult } from './runner';

interface Clock {
  value: SpeechPosition;
  received: number;
}

// В main только доставка и привязка. Нативный рантайм живёт в другом
// процессе, даже при аварийном выходе он не уносит с собой голосовой ход.
export class BodyExecutor {
  private child?: UtilityProcess;
  private unsubscribe?: () => void;
  private timeout?: NodeJS.Timeout;
  private queued = 0;
  private clock?: Clock;
  private current?: { turnId: number; segment: number };
  private early?: WindowResult;
  private visible = false;
  private recent: BodyBlock[] = [];
  private droppedTurn?: number;
  private lastWarning = -Infinity;

  constructor(
    private output: (block: BodyBlock | null) => void,
    private failure: (reason: BodyFailure) => void,
  ) {}

  start(dir: string): void {
    const child = utilityProcess.fork(join(__dirname, 'openani.js'), [dir], {
      serviceName: 'OpenANI',
    });
    this.child = child;
    child.once('exit', () => {
      if (this.child === child) this.fail('stopped');
    });
    child.on('message', (message: Response) => {
      if (this.child !== child) return;
      try {
        switch (message.type) {
          case 'ready':
          case 'alive':
            this.watch(5000);
            break;
          case 'failed':
            this.fail(message.reason);
            break;
          case 'ack':
            this.queued--;
            break;
          case 'window':
            this.accept(message);
            break;
        }
      } catch {
        this.fail('compute');
      }
    });
    this.watch(15000);
    this.unsubscribe = speechFeed.subscribe('body', this.receive);
    this.show(true);
  }

  private watch(ms: number): void {
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => this.fail('stopped'), ms);
  }

  private fail(reason: BodyFailure): void {
    this.stop();
    this.failure(reason);
  }

  // При долгом медленном потоке достаточно одной записи в минуту.
  private warnOnce(message: string): void {
    const now = performance.now();
    if (now - this.lastWarning < 60000) return;
    this.lastWarning = now;
    console.warn('[OpenANI]', message);
  }

  private post(message: Request): void {
    try {
      this.child?.postMessage(message);
    } catch {
      this.fail('stopped');
    }
  }

  private receive = (event: SpeechEvent): void => {
    if (event.type === 'cancel') {
      this.droppedTurn = undefined;
      this.current = this.clock = this.early = undefined;
      this.clear();
    } else {
      if (event.turnId === this.droppedTurn) return;
      this.current ??= { turnId: event.turnId, segment: 0 };
      if (event.type === 'plan' && event.segment !== this.current.segment) {
        this.current.segment = event.segment;
        this.clock = this.early = undefined;
        this.clear();
      }
      if (event.type === 'position') {
        this.clock = { value: event, received: performance.now() };
        if (this.early) {
          const block = this.early;
          this.early = undefined;
          this.accept(block);
        }
      }
      if (event.type === 'samples') {
        if (this.queued >= 512) {
          // Нельзя склеивать PCM через пропущенную порцию. Отменяем только
          // анализ тела до следующего хода. Уже отправленные ack ещё придут.
          this.droppedTurn = event.turnId;
          this.current = this.clock = this.early = undefined;
          this.clear();
          this.post({ type: 'cancel', turnId: event.turnId });
          this.warnOnce('IPC queue full, skipping gestures for this turn');
          return;
        }
        this.queued++;
      }
    }
    this.post(event);
  };

  private clear(): void {
    this.recent.length = 0;
    this.output(null);
  }

  private accept(block: WindowResult): void {
    const { turnId, segment, first, poses, anchor, rest, origin } = block;
    if (!this.visible || this.current?.turnId !== turnId || this.current.segment !== segment)
      return;
    if (!valid(poses, 12 * 427) || !valid(anchor, 427) || !valid(rest, 427) || !valid(origin, 3))
      return this.fail('compute');
    const clock = this.clock;
    // PCM может опередить даже создание AudioContext. Ничего не выдаём
    // без поколения и реальной позиции воспроизведения.
    if (!clock) {
      this.early = block;
      return;
    }
    const key = clock.value;
    if (!speechFeed.current(key) || !key.running) return;
    // Сравниваем с позицией звука в момент выдачи, в том числе для раннего блока,
    // который ждал первых часов. Короткий остаток окна даёт рывок.
    const positionMs = key.position * 1000 + (performance.now() - clock.received);
    const lateMs = positionMs - first * (1000 / 30);
    if (lateMs > 200) return this.warnOnce('Skipping late poses, waiting for fresh motion');
    const end = block.final ? block.samples / HOP : null;
    const packet = {
      turnId,
      playEpoch: key.playEpoch,
      segment,
      first,
      poses,
      anchor,
      rest,
      origin,
      end,
    };
    this.recent.push(packet);
    if (this.recent.length > 4) this.recent.shift();
    this.output(packet);
  }

  show(visible: boolean): void {
    this.visible = visible;
    this.post({ type: 'visibility', visible });
    if (!visible) this.early = undefined;
    else if (this.clock && speechFeed.current(this.clock.value)) {
      // Новый риг после передачи Home ↔ компаньон. Часы продолжают идти
      // в Home. Не ждём следующего расчёта и не запускаем звук повторно.
      const { value, received } = this.clock;
      const frame = (value.position + (performance.now() - received) / 1000) * 30;
      for (const packet of this.recent) {
        if (packet.first + 12 > frame) this.output(packet);
      }
    }
  }

  stop(): void {
    const child = this.child;
    this.child = undefined;
    clearTimeout(this.timeout);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    child?.kill();
    this.clear();
  }
}

function valid(data: Float32Array, length: number): boolean {
  return data instanceof Float32Array && data.length === length && data.every(Number.isFinite);
}
