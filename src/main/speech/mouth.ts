import type { LipBlock } from '../../preload/lipsync';
import type { SpeechPlan } from '../../preload/speech-audio';
import type { SpeechEvent } from './feed';
import { Formants } from './formants';
import { SpeechSamples } from './samples';

type Samples = Extract<SpeechEvent, { type: 'samples' }>;

// До plan индекс у PCM уже есть, но неизвестно, пойдёт ли он встык.
// WAV/MP3, наоборот, приходят после plan. Оба пути обрабатываем по одним часам.
export class MouthStream {
  private pending: Samples[] = [];
  private plan?: SpeechPlan;
  private converter = new SpeechSamples(8000);
  private analyzer = new Formants();
  private frames: Float32Array[] = [];
  private first = 0;
  private sent = 0;
  private cursor = 0;
  private ended = false;
  private queuedSec = 0;
  private dropped = false;
  private work?: NodeJS.Immediate;
  private visible = true;

  constructor(private output: (block: LipBlock | null) => void) {}

  private reset(): void {
    clearImmediate(this.work);
    this.work = undefined;
    this.plan = undefined;
    this.converter.finish();
    this.analyzer.reset();
    this.frames.length = 0;
    this.first = this.sent = this.cursor = 0;
    this.ended = false;
    this.output(null);
  }

  dispose(): void {
    this.pending.length = 0;
    this.queuedSec = 0;
    this.dropped = false;
    this.reset();
  }

  show(visible: boolean): void {
    this.visible = visible;
    this.sent = 0;
    if (visible) this.wake();
  }

  receive = (event: SpeechEvent): void => {
    if (this.dropped && event.type !== 'cancel') return;
    switch (event.type) {
      case 'cancel':
        return this.dispose();
      case 'plan':
        if (this.plan && this.plan.segment !== event.segment) {
          this.reset();
          this.pending = this.pending.filter((s) => s.index >= event.segment);
          this.queuedSec = this.pending.reduce((sum, s) => sum + s.samples.length / s.rate, 0);
        }
        this.plan = event;
        break;
      case 'position':
        this.cursor = Math.max(0, Math.floor(event.position * 50));
        break;
      case 'samples':
        this.queuedSec += event.samples.length / event.rate;
        if (this.queuedSec > 60.001 || this.pending.length >= 2048) {
          this.dispose();
          this.dropped = true;
          return;
        }
        this.pending.push(event);
        break;
      case 'end':
        this.ended = true;
        break;
    }
    this.wake();
  };

  private wake(): void {
    if (!this.dropped && this.visible && this.plan && !this.work)
      this.work = setImmediate(this.flush);
  }

  private append = (frame: Float32Array): void => {
    this.frames.push(frame);
  };

  // Достаточно полсекунды вперёд даже для длинного WAV. Догоняем после
  // смены окна короткими порциями, не задерживая main и отправку звука.
  private flush = (): void => {
    this.work = undefined;
    const plan = this.plan;
    if (!plan || !this.visible) return;
    try {
      this.process(plan);
    } catch {
      // Ошибка вычисления или закрытие окна не должны останавливать main и TTS.
      this.dropped = true;
      this.pending.length = 0;
      clearImmediate(this.work);
      this.work = undefined;
      console.warn('[LipSync] Skipping remaining mouth frames for this turn');
    }
  };

  private process(plan: SpeechPlan): void {
    const start = performance.now();
    while (this.pending.length && this.first + this.frames.length < this.cursor + 25) {
      const item = this.pending[0];
      if (item.index > plan.index) break;
      this.pending.shift();
      this.queuedSec -= item.samples.length / item.rate;
      this.analyzer.push(this.converter.push(item.samples, item.rate), this.append);
      if (performance.now() - start > 2) {
        this.wake();
        break;
      }
    }
    if (this.ended && !this.pending.length) {
      this.analyzer.push(this.converter.finish(), this.append);
      this.analyzer.finish(this.append);
      this.frames.push(new Float32Array(5));
      this.ended = false;
    }
    // Запас слева для интерполяции и задержки IPC компаньона.
    const drop = Math.min(this.frames.length, this.cursor - this.first - 8);
    if (drop > 0) {
      this.frames.splice(0, drop);
      this.first += drop;
    }
    const end = this.first + this.frames.length;
    if (end <= this.cursor || end <= this.sent || this.sent > this.cursor + 12) return;
    const weights = new Float32Array(this.frames.length * 5);
    this.frames.forEach((frame, i) => weights.set(frame, i * 5));
    const { turnId, playEpoch, segment } = plan;
    this.output({ turnId, playEpoch, segment, first: this.first, weights });
    this.sent = end;
  }
}
