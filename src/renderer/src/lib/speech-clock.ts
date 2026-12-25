import type { SpeechKey, SpeechPlan, SpeechPosition } from '../../../preload/speech-audio';

// Верхняя граница жизни метки после выхода звука. Кривую затухания выбирает
// потребитель. Эти часы не удерживают ни playbackDone, ни AudioContext.
const RELEASE_SEC = 22 / 30;

type Output = Pick<
  AudioContext,
  'currentTime' | 'state' | 'getOutputTimestamp' | 'baseLatency' | 'outputLatency'
>;

export function outputTime(ctx: Output, now: number): { time: number; device: boolean } {
  const head = ctx.currentTime;
  // На старте Chromium возвращает нули, после suspend бывает старая пара.
  if (ctx.state === 'running') {
    try {
      const t = ctx.getOutputTimestamp();
      if (t.contextTime && t.performanceTime) {
        const age = (now - t.performanceTime) / 1000;
        const time = t.contextTime + age;
        if (Math.abs(age) < 0.25 && time >= 0 && time <= head + 0.01) {
          return { time: Math.min(head, time), device: true };
        }
      }
    } catch {
      // На устройстве нет метки вывода.
    }
  }
  return {
    time: Math.max(0, head - (ctx.baseLatency || 0) - (ctx.outputLatency || 0)),
    device: false,
  };
}

interface Segment extends SpeechKey {
  segment: number;
  start: number;
  end: number;
}

export class SpeechClock {
  // При повторном старте звук прошлого сегмента ещё может идти на устройстве.
  // Встык идущие источники занимают одну запись независимо от длины ответа.
  private segments: Segment[] = [];
  private cursor = 0;

  schedule(
    key: SpeechKey,
    index: number,
    when: number,
    buffer: Pick<AudioBuffer, 'sampleRate' | 'length' | 'duration'>,
  ): SpeechPlan {
    const { sampleRate: rate, length, duration } = buffer;
    const { turnId, playEpoch } = key;
    let last = this.segments.at(-1);
    if (!last || last.turnId !== turnId || last.playEpoch !== playEpoch || when > last.end + 1e-6) {
      // Номер первого чанка однозначно задаёт сегмент даже после долгой паузы.
      last = { turnId, playEpoch, segment: index, start: when, end: when };
      this.segments.push(last);
      if (this.segments.length > 8) this.segments.shift();
    }
    last.end = when + duration;
    return {
      type: 'plan',
      turnId,
      playEpoch,
      index,
      segment: last.segment,
      when,
      duration,
      rate,
      length,
    };
  }

  read(ctx: Output, now: number): SpeechPosition | null {
    if (!this.segments.length) return null;
    const { time, device } = outputTime(ctx, now);
    this.cursor = Math.max(this.cursor, time);
    while (this.segments.length > 1 && this.cursor >= this.segments[0].end) {
      this.segments.shift();
    }
    const { turnId, playEpoch, segment, start, end } = this.segments[0];
    if (this.cursor >= end + RELEASE_SEC) {
      this.segments.length = 0;
      return null;
    }
    return {
      type: 'position',
      turnId,
      playEpoch,
      segment,
      duration: end - start,
      position: this.cursor - start,
      running: ctx.state === 'running',
      device,
    };
  }

  reset(): void {
    this.segments.length = 0;
    this.cursor = 0;
  }
}

// Время прихода отсчитываем в своём окне. При потере связи экстраполяция
// ограничена тремя периодами передачи, просроченную позу применять нельзя.
export class RemoteSpeechClock {
  private snapshot: SpeechPosition | null = null;
  private received = 0;

  update(snapshot: SpeechPosition | null, now: number): void {
    this.snapshot = snapshot;
    this.received = now;
  }

  read(now: number): SpeechPosition | null {
    const s = this.snapshot;
    const age = (now - this.received) / 1000;
    if (!s || age < 0 || age > 0.1) return null;
    const position = s.position + (s.running ? age : 0);
    return position < s.duration + RELEASE_SEC ? { ...s, position } : null;
  }
}
