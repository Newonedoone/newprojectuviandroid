import type { SpeechMessage, SpeechPlan, SpeechPosition } from '../../preload/speech-audio';
import type { AudioChunkPayload } from '../agent/orchestrator';

// Блоки моно до привязки к позе. offset измеряется в отсчётах источника.
// PCM может прийти раньше plan. Ключ для соединения — turnId и index.
// Время применения задаёт только plan с поколением воспроизведения из Home.
export type SpeechEvent =
  | {
      type: 'samples';
      turnId: number;
      index: number;
      rate: number;
      offset: number;
      samples: Float32Array;
    }
  | SpeechPlan
  | SpeechPosition
  | { type: 'synthesized' | 'end' | 'cancel'; turnId: number };

type Listener = (event: SpeechEvent) => void;

interface Expected {
  rate?: number;
  length?: number;
  received: number;
  deferred?: () => void;
}

const BLOCK = 8192;
const MAX_PENDING = 128;
const MAX_SEC = 60;

// Один ход. Различаем порядок выдачи TTS, планирования и дочитывания
// последнего декодированного блока. Не держим историю уже отданного звука.
class Input {
  expected: Expected[] = [];
  sent = 0;
  next = 0;
  epoch?: number;
  last?: SpeechPlan;
  synthesized = false;
  closed = false;
  pendingSec = 0;
  segmentStart = 0;
  position = -Infinity;
  updated = 0;

  constructor(
    readonly turnId: number,
    readonly listeners: Set<Listener>,
  ) {}
}

export class SpeechFeed {
  private listeners = new Map<'body' | 'mouth', Listener>();
  private input?: Input;
  private pending: (() => void)[] = [];
  private work?: NodeJS.Immediate;
  private expiration?: NodeJS.Timeout;

  get enabled(): boolean {
    return this.listeners.size > 0;
  }

  wants(chunk: AudioChunkPayload): boolean {
    return this.enabled && (chunk.index === 0 || this.input?.turnId === chunk.turnId);
  }

  // Проверка для асинхронного результата исполнителя. После отмены или
  // смены документа и после реального разрыва старая привязка недействительна.
  current(key: Pick<SpeechPlan, 'turnId' | 'playEpoch' | 'segment'>): boolean {
    const input = this.input;
    const plan = input?.last;
    return (
      !!input &&
      !!plan &&
      performance.now() - input.updated < 250 &&
      plan.turnId === key.turnId &&
      plan.playEpoch === key.playEpoch &&
      plan.segment === key.segment
    );
  }

  // Подписчик подключается с начала следующей реплики. Снятие подписки
  // действует сразу и исключает доставку накопленных событий новой модели.
  subscribe(kind: 'body' | 'mouth', listener: Listener): () => void {
    if (this.listeners.has(kind)) throw new Error('Duplicate speech subscription');
    this.listeners.set(kind, listener);
    return () => {
      if (this.listeners.get(kind) !== listener) return;
      this.listeners.delete(kind);
      this.input?.listeners.delete(listener);
      if (!this.input?.listeners.size) this.cancel();
    };
  }

  private notify(input: Input, event: SpeechEvent): void {
    for (const listener of input.listeners) {
      try {
        listener(event);
      } catch {
        input.listeners.delete(listener);
        console.warn('[SpeechAudio] Consumer failed');
      }
    }
  }

  cancel(): void {
    const input = this.input;
    this.input = undefined;
    clearTimeout(this.expiration);
    clearImmediate(this.work);
    this.work = undefined;
    this.pending.length = 0;
    if (input) this.notify(input, { type: 'cancel', turnId: input.turnId });
  }

  // Сначала отправляем звук в Home. Ранний PCM не ждёт ответа оттуда.
  // Ограничиваем обработку за проход, чтобы крупный ответ не занял цикл main.
  private enqueue(task: () => void): void {
    if (this.pending.length >= 512) return this.cancel();
    this.pending.push(task);
    if (!this.work) this.work = setImmediate(this.flush);
  }

  private flush = (): void => {
    this.work = undefined;
    const start = performance.now();
    try {
      while (this.pending.length) {
        this.pending.shift()!();
        if (performance.now() - start >= 2) break;
      }
    } catch {
      this.cancel();
    }
    if (this.pending.length && !this.work) this.work = setImmediate(this.flush);
  };

  private renew(): void {
    clearTimeout(this.expiration);
    this.expiration = setTimeout(() => this.cancel(), 65000);
    this.expiration.unref();
  }

  // Вызывается только после отправки agent:event. Не передаём владение
  // исходными байтами и не читаем содержимое WAV/MP3 здесь.
  sent(chunk: AudioChunkPayload): void {
    if (!this.wants(chunk)) return;
    const { turnId, index, format, data } = chunk;
    if (index === 0) {
      this.cancel();
      this.input = new Input(turnId, new Set(this.listeners.values()));
    }
    const input = this.input;
    if (!input || input.turnId !== turnId || input.sent !== index || input.synthesized) return;
    if (input.expected.length >= MAX_PENDING) return this.cancel();
    this.renew();
    input.sent++;
    const expected: Expected = { received: 0 };
    input.expected.push(expected);
    if (format !== 'pcm') return;
    const rate = chunk.sampleRate || 24000;
    const length = Math.floor(data.byteLength / 2);
    if (!validRate(rate) || !length || input.pendingSec + length / rate > MAX_SEC)
      return this.cancel();
    input.pendingSec += length / rate;
    expected.rate = rate;
    expected.length = length;
    // Если формат сменился в пределах хода, ранний PCM не может обогнать
    // предыдущий WAV/MP3, который ещё декодируется в Home.
    if (input.expected.some((item) => item.rate === undefined)) {
      expected.deferred = () => this.pcm(input, index, data, rate, length);
    } else this.pcm(input, index, data, rate, length);
  }

  private pcm(input: Input, index: number, data: Uint8Array, rate: number, length: number): void {
    const { turnId } = input;
    for (let offset = 0; offset < length; offset += BLOCK) {
      if (!this.input) break;
      this.enqueue(() => {
        const n = Math.min(BLOCK, length - offset);
        const view = new DataView(data.buffer, data.byteOffset + offset * 2, n * 2);
        const samples = new Float32Array(n);
        for (let i = 0; i < n; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
        this.notify(input, { type: 'samples', turnId, index, offset, rate, samples });
      });
    }
  }

  synthesized(turnId: number): void {
    const input = this.input;
    if (!input || input.turnId !== turnId || input.synthesized) return;
    input.synthesized = true;
    this.enqueue(() => this.notify(input, { type: 'synthesized', turnId }));
  }

  // Возвращаем только проверенную позицию для ретрансляции в компаньон.
  receive(msg: SpeechMessage): SpeechPosition | null {
    const input = this.input;
    if (
      !input ||
      msg?.turnId !== input.turnId ||
      !Number.isSafeInteger(msg.playEpoch) ||
      msg.playEpoch < 0 ||
      (input.epoch !== undefined && msg.playEpoch !== input.epoch)
    )
      return null;
    const { turnId } = input;
    const last = input.last;
    if (msg.type === 'position') {
      if (
        !last ||
        msg.segment !== last.segment ||
        typeof msg.running !== 'boolean' ||
        typeof msg.device !== 'boolean' ||
        !Number.isFinite(msg.position) ||
        !Number.isFinite(msg.duration) ||
        msg.duration <= 0 ||
        Math.abs(msg.duration - (last.when + last.duration - input.segmentStart)) > 1e-5 ||
        msg.position < input.position ||
        msg.position < -2 ||
        msg.position > msg.duration + 1
      )
        return null;
      const { playEpoch, segment, position, duration, running, device } = msg;
      input.position = position;
      input.updated = performance.now();
      const snapshot: SpeechPosition = {
        type: 'position',
        turnId,
        playEpoch,
        segment,
        position,
        duration,
        running,
        device,
      };
      this.enqueue(() => this.notify(input, snapshot));
      return snapshot;
    }
    if (msg.type === 'abort') {
      this.cancel();
      return null;
    }
    if (input.closed) return null;
    if (msg.type === 'end') {
      if (!input.synthesized || input.expected.length) return null;
      input.closed = true;
      this.enqueue(() => this.notify(input, { type: 'end', turnId }));
      return null;
    }
    const item = input.expected[0];
    if (!item || !('index' in msg) || msg.index !== input.next) return null;
    if (msg.type === 'plan') {
      const { index, segment, when, length, rate, duration, playEpoch } = msg;
      const previousEnd = last && last.when + last.duration;
      const continuous = previousEnd !== undefined && Math.abs(when - previousEnd) <= 1e-6;
      if (
        last?.index === index ||
        !Number.isFinite(when) ||
        when < 0 ||
        (previousEnd !== undefined && when < previousEnd - 1e-6) ||
        segment !== (continuous ? last?.segment : index) ||
        !validRate(rate) ||
        !Number.isSafeInteger(length) ||
        length < 1 ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        duration > MAX_SEC ||
        Math.abs(duration - length / rate) > 1e-6 ||
        (item.rate !== undefined && (item.rate !== rate || item.length !== length))
      )
        return null;
      if (!continuous) {
        input.segmentStart = when;
        input.position = -Infinity;
      }
      input.updated = performance.now();
      input.epoch = playEpoch;
      const plan: SpeechPlan = {
        type: 'plan',
        turnId,
        playEpoch,
        index,
        segment,
        when,
        length,
        rate,
        duration,
      };
      input.last = plan;
      this.enqueue(() => this.notify(input, plan));
      if (item.rate === undefined) return null;
      input.pendingSec -= length / rate;
    } else if (msg.type === 'decoded') {
      const { index, samples, offset } = msg;
      if (
        !last ||
        last.index !== index ||
        item.rate !== undefined ||
        offset !== item.received ||
        !(samples instanceof Float32Array) ||
        samples.length < 1 ||
        samples.length > BLOCK ||
        samples.buffer.byteLength !== samples.byteLength ||
        offset + samples.length > last.length ||
        !samples.every(Number.isFinite)
      )
        return null;
      item.received += samples.length;
      this.enqueue(() =>
        this.notify(input, { type: 'samples', turnId, index, offset, rate: last.rate, samples }),
      );
      if (item.received < last.length) return null;
    } else return null;
    input.next++;
    input.expected.shift();
    if (item.rate === undefined) {
      for (const waiting of input.expected) {
        if (!waiting.deferred) break;
        waiting.deferred();
        waiting.deferred = undefined;
      }
    }
    return null;
  }
}

function validRate(rate: number): boolean {
  return Number.isInteger(rate) && rate >= 8000 && rate <= 96000;
}

export const speechFeed = new SpeechFeed();
