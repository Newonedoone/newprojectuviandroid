// Для синхронизации губ определяем только гласные.
// Окна центрированы на сетке 50 Гц. Нули только за границами сегмента.
const SIZE = 240;
const ORDER = 10;
const BINS = 65;
const HOP = 160;
const anchors = [
  [760, 1380],
  [300, 2350],
  [360, 880],
  [500, 2050],
  [525, 1030],
];

export class Formants {
  private hann = Float32Array.from(
    { length: SIZE },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SIZE - 1)),
  );
  private cos = new Float32Array(BINS * (ORDER + 1));
  private sin = new Float32Array(this.cos.length);
  private signal = new Float32Array(SIZE);
  private r = new Float32Array(ORDER + 1);
  private lpc = new Float32Array(ORDER + 1);
  private prev = new Float32Array(ORDER + 1);
  private env = new Float32Array(BINS);
  private window = new Float32Array(SIZE);
  private filled = SIZE / 2;

  constructor() {
    for (let i = 0, k = 0; i < BINS; i++) {
      for (let j = 0; j <= ORDER; j++, k++) {
        const angle = (2 * Math.PI * (180 + 45 * i) * j) / 8000;
        this.cos[k] = Math.cos(angle);
        this.sin[k] = Math.sin(angle);
      }
    }
  }

  push(samples: Float32Array, emit: (frame: Float32Array) => void): void {
    let offset = 0;
    while (offset < samples.length) {
      const n = Math.min(SIZE - this.filled, samples.length - offset);
      this.window.set(samples.subarray(offset, offset + n), this.filled);
      offset += n;
      this.filled += n;
      if (this.filled === SIZE) {
        emit(this.analyze());
        this.window.copyWithin(0, HOP);
        this.filled -= HOP;
      }
    }
  }

  finish(emit: (frame: Float32Array) => void): void {
    if (this.filled > SIZE / 2) {
      this.window.fill(0, this.filled);
      emit(this.analyze());
    }
    this.reset();
  }

  reset(): void {
    this.filled = SIZE / 2;
    this.window.fill(0);
  }

  private analyze(): Float32Array {
    const { window, hann, signal, r, lpc, prev, env } = this;
    let power = 0,
      last = 0;
    for (let i = 0; i < SIZE; i++) {
      const x = window[i];
      power += x * x * hann[i];
      signal[i] = (x - 0.94 * last) * hann[i];
      last = x;
    }
    const weights = new Float32Array(5);
    const rms = Math.sqrt(power / (SIZE / 2));
    const gain = Math.min(1, Math.sqrt(Math.max(0, rms - 0.0025) * 8));
    if (!gain) return weights;

    // Автокорреляция и рекурсия Левинсона — Дурбина с ограничением отражений.
    for (let lag = 0; lag <= ORDER; lag++) {
      let sum = 0;
      for (let i = lag; i < SIZE; i++)
        sum = Math.fround(sum + Math.fround(signal[i] * signal[i - lag]));
      r[lag] = sum;
    }
    lpc[0] = 1;
    let error = r[0] * 1.001 + 1e-10;
    for (let i = 1; i <= ORDER; i++) {
      let sum = r[i];
      for (let j = 1; j < i; j++) sum += lpc[j] * r[i - j];
      const k = Math.max(-0.98, Math.min(0.98, -sum / error));
      prev.set(lpc);
      for (let j = 1; j < i; j++) lpc[j] = prev[j] + k * prev[i - j];
      lpc[i] = k;
      error = Math.max(error * (1 - k * k), 1e-10);
    }

    for (let i = 0, k = 0; i < BINS; i++) {
      let re = 0,
        im = 0;
      for (let j = 0; j <= ORDER; j++, k++) {
        re += lpc[j] * this.cos[k];
        im += lpc[j] * this.sin[k];
      }
      env[i] = 1 / (re * re + im * im + 1e-8);
    }
    const f1 = this.peak(225, 935);
    const f2 = this.peak(Math.max(720, f1 + 170), 2950);
    let total = 0;
    for (let i = 0; i < 5; i++) {
      const low = Math.log(f1 / anchors[i][0]) / 0.24;
      const high = Math.log(f2 / anchors[i][1]) / 0.21;
      weights[i] = Math.exp(-0.5 * (low * low + high * high));
      total += weights[i];
    }
    for (let i = 0; i < 5; i++) weights[i] *= gain / Math.max(total, 1e-12);
    return weights;
  }

  private peak(lo: number, hi: number): number {
    const env = this.env;
    const first = Math.ceil((lo - 180) / 45);
    const last = Math.floor((hi - 180) / 45);
    let best = first,
      highest = 0;
    for (let i = first; i <= last; i++) {
      if (env[i] >= env[best]) best = i;
      if (env[i] >= env[i - 1] && env[i] >= env[i + 1]) highest = Math.max(highest, env[i]);
    }
    for (let i = first; i <= last; i++) {
      if (env[i] >= highest * 0.1 && env[i] >= env[i - 1] && env[i] >= env[i + 1])
        return 180 + 45 * i;
    }
    return 180 + 45 * best;
  }
}
