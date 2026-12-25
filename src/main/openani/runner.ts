import type { BodyPoses } from '../../preload/openani';
import type { SpeechEvent } from '../speech/feed';
import { HOP, type Segment } from './audio';
import type { BodyModel } from './model';
import type { Steering } from './motion';
import { SpeechStream, windowReady } from './stream';

const FRAME = 1000 / 30;
const PERIOD = 12 * FRAME;

// Медленный приход PCM не характеризует загрузку CPU. Учитываем только
// длительность вычисления. После трёх срывов даём машине передышку,
// далее пробуем через 1, 2, 4, 8 с до первого нормального результата.
class ComputeBudget {
  private overruns = 0;
  private nextMs = 0;

  record(computeMs: number, now: number): void {
    this.overruns = computeMs > PERIOD ? Math.min(6, this.overruns + 1) : 0;
    this.nextMs = this.overruns < 3 ? 0 : now + 1000 * 2 ** (this.overruns - 3);
    if (this.overruns === 3) console.info('[OpenANI] Reducing inference rate under load');
  }

  remaining(now: number): number {
    return Math.max(0, this.nextMs - now);
  }
}

export interface WindowResult extends BodyPoses {
  type: 'window';
  turnId: number;
  segment: number;
  first: number;
  samples: number;
  final: boolean;
}

// Храним только последние исходные позы. nextMs — начало ещё не рассчитанного
// окна по локальным часам исполнителя. В момент разрыва отматываем прогноз,
// сохраняя последние четыре кадра ДО новой границы.
class History {
  frames: Float32Array[] = [];
  nextMs = 0;

  append(poses: Float32Array[], startMs: number): void {
    this.frames = this.frames.concat(poses).slice(-60);
    this.nextMs = startMs + PERIOD;
  }

  rewind(at: number): void {
    const ahead = Math.max(0, Math.round((this.nextMs - at) / FRAME));
    this.frames.length = Math.max(0, this.frames.length - ahead);
    this.nextMs = at;
  }
}

// Только в дочернем процессе. В каждый момент максимум один вызов модели.
// Таймер нужен для тишины и точного порога 120 мс между метками устройства.
export class BodyRunner {
  private stream = new SpeechStream();
  private history = new History();
  private steering: Steering = {};
  private timer?: NodeJS.Timeout;
  private running = false;
  private visible = false;
  private active?: AbortController;
  private budget = new ComputeBudget();
  private tail?: Segment;
  private origin?: Float32Array;

  constructor(
    private model: BodyModel,
    private send: (block: WindowResult) => void,
    private fail: (reason: 'compute') => void,
  ) {}

  show(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.active?.abort();
    clearTimeout(this.timer);
    if (!this.stream.source) this.history.rewind(performance.now());
    if (visible) this.wake();
  }

  receive(event: SpeechEvent): void {
    const now = performance.now();
    const previous = this.stream.source;
    this.stream.receive(event, now);
    if (this.stream.source !== previous) {
      this.active?.abort();
      if (!this.stream.source) this.history.rewind(now);
      this.tail = undefined;
    }
    this.wake();
  }

  private wake(ms = 0): void {
    if (this.running || !this.visible) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        this.running = true;
        void this.step()
          .then((next) => {
            this.running = false;
            if (next !== null) this.wake(next);
          })
          .catch(() => this.fail('compute'));
      },
      Math.max(0, Math.ceil(ms)),
    );
  }

  private async step(): Promise<number | null> {
    if (!this.visible) return null;
    const now = performance.now();
    // Метки устройства и новые чанки могут будить таймер. Они обновляют
    // положение, но не отменяют паузу после слишком долгого вычисления.
    const remaining = this.budget.remaining(now);
    if (remaining > 0) return remaining;
    const s = this.stream.source;
    const history = this.history;
    let due = Math.max(now, history.nextMs);
    let first = 0;
    let parts: Segment[] = [];
    let speech = false;
    let release = false;
    let samples = 0;
    let final = false;
    if (s) {
      if (!s.running) return null;
      if (s.first && s.startMs === undefined) return null;
      // После сна или скрытия не прокручиваем в ускоренном темпе старые окна.
      const position = s.startMs === undefined ? 0 : now - s.startMs;
      const current = Math.floor(Math.max(0, position) / PERIOD) * 12;
      if (s.first < current) s.first = current;
      first = s.first;
      due = (s.startMs ?? now) + first * FRAME;
      samples = s.length;
      final = s.final;
      speech = first * HOP < samples;
      if (speech) {
        // Не опережаем часы более чем на два окна даже с целым WAV.
        if (due - now > 520) return due - now - 520;
        if (!windowReady(first, samples, final, due - now))
          return first && due - now > 120 ? due - now - 120 : null;
        const budget = this.stream.startupBudget(now);
        if (budget > 0) return budget;
        parts = [s.context()];
      } else if (final || (s.startMs !== undefined && position > 1000 * s.duration)) {
        // Например, ожидание инструмента после voice_note. Уже выданный
        // звук кончился, а завершения синтеза всего хода ещё нет.
        // После конца TTS отдаём ещё 22 движущиеся позы. Готовим их
        // с тем же запасом, что и речь, иначе до стыка приёмник обнаружит разрыв.
        release = first < samples / HOP + 22;
        const lead = release && final ? 520 : 120;
        if (due - now > lead) return due - now - lead;
        if (final && first < Math.ceil(samples / HOP) + 46) {
          this.tail ??= s.context();
          parts = [this.tail];
        }
      } else return null;
    } else if (due - now > 120) return due - now - 120;

    if (speech && !first) history.rewind(due);
    const steering = { ...this.steering };
    const job = new AbortController();
    this.active = job;
    const result = await this.model
      .window(first, parts, history.frames.slice(-4), steering, undefined, job.signal)
      .catch((error: unknown) => {
        if (!job.signal.aborted) throw error;
        return null;
      });
    this.active = undefined;
    if (!result || job.signal.aborted || !this.visible) return 0;
    const { poses, anchor, rest } = result;
    this.origin ??= poses[0].slice(0, 3);
    const finished = performance.now();
    const computeMs = finished - now;
    this.budget.record(computeMs, finished);
    this.steering = steering;
    history.append(poses, s?.startMs !== undefined ? s.startMs + first * FRAME : due);
    if (s) {
      s.first += 12;
      if (speech || release) {
        const packed = new Float32Array(12 * 427);
        poses.forEach((p, i) => packed.set(p, i * 427));
        this.send({
          type: 'window',
          turnId: s.turnId,
          segment: s.segment,
          first,
          samples,
          final,
          poses: packed,
          origin: this.origin,
          anchor,
          rest,
        });
      }
    }
    return 0;
  }
}
