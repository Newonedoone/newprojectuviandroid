import type {
  SpeechKey,
  SpeechMessage,
  SpeechPlan,
  SpeechPosition,
} from '../../../preload/speech-audio';
import { SpeechClock } from './speech-clock';

// Работа с декодированными данными начинается только ПОСЛЕ source.start.
// Пока нет подписчиков в main, экземпляр и таймеры не создаются.
export class SpeechOutput {
  private clock = new SpeechClock();
  private queue: { plan: SpeechPlan; buffer?: AudioBuffer; offset: number }[] = [];
  private queuedSec = 0;
  private queuedBytes = 0;
  private pump?: ReturnType<typeof setTimeout>;
  private tick?: ReturnType<typeof setInterval>;
  private closing = false;
  private closed = false;

  constructor(
    readonly key: SpeechKey,
    private ctx: AudioContext,
    private send: (msg: SpeechMessage) => void,
  ) {}

  schedule(index: number, when: number, buffer: AudioBuffer, pcm: boolean): void {
    if (this.closed) return;
    const bytes = pcm ? 0 : buffer.length * buffer.numberOfChannels * 4;
    if (
      this.queuedBytes + bytes > 32 * 1024 * 1024 ||
      this.queue.length >= 128 ||
      this.queuedSec + buffer.duration > 60 ||
      buffer.numberOfChannels > 8 ||
      buffer.sampleRate > 96000
    ) {
      this.abort();
      return;
    }
    const plan = this.clock.schedule(this.key, index, when, buffer);
    this.queue.push({ plan, buffer: pcm ? undefined : buffer, offset: 0 });
    this.queuedSec += buffer.duration;
    this.queuedBytes += bytes;
    this.wake();
    if (this.tick === undefined) this.tick = setInterval(this.update, 33);
  }

  abort(): void {
    if (!this.closed) this.post({ type: 'abort', ...this.key });
    this.dispose();
  }

  get position(): SpeechPosition | null {
    return this.clock.read(this.ctx, performance.now());
  }

  private update = (): void => {
    if (this.ctx.state === 'closed') return this.abort();
    const position = this.position;
    if (position) this.post(position);
    else {
      clearInterval(this.tick);
      this.tick = undefined;
    }
  };

  private post(event: SpeechMessage): void {
    try {
      this.send(event);
    } catch {
      this.dispose();
    }
  }

  private flush = (): void => {
    this.pump = undefined;
    if (this.closed) return;
    const item = this.queue[0];
    if (!item) {
      if (this.closing) this.post({ type: 'end', ...this.key });
      return;
    }
    const { plan, buffer, offset } = item;
    if (!offset) this.post(plan);
    if (buffer) {
      const n = Math.min(8192, buffer.length - offset);
      const samples = new Float32Array(n);
      buffer.copyFromChannel(samples, 0, offset);
      const channels = buffer.numberOfChannels;
      if (channels > 1) {
        const scratch = new Float32Array(n);
        for (let c = 1; c < channels; c++) {
          buffer.copyFromChannel(scratch, c, offset);
          for (let i = 0; i < n; i++) samples[i] += scratch[i];
        }
        for (let i = 0; i < n; i++) samples[i] /= channels;
      }
      this.post({ type: 'decoded', ...this.key, index: plan.index, offset, samples });
      item.offset += n;
    }
    if (!buffer || item.offset === plan.length) {
      this.queue.shift();
      this.queuedSec -= plan.duration;
      if (buffer) this.queuedBytes -= buffer.length * buffer.numberOfChannels * 4;
    }
    if (this.queue.length || this.closing) this.wake();
  };

  private wake(): void {
    if (!this.closed && this.pump === undefined) {
      this.pump = setTimeout(() => {
        try {
          this.flush();
        } catch {
          this.abort();
        }
      }, 0);
    }
  }

  finish(): void {
    this.closing = true;
    this.wake();
  }

  dispose(): void {
    this.closed = true;
    clearTimeout(this.pump);
    clearInterval(this.tick);
    this.clock.reset();
    this.queue.length = 0;
  }
}
