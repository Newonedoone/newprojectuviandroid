// В Uvi расчёт признаков адаптирован для потока с неизвестной длительностью.
// Банк фильтров берём из комплекта модели. При 24 кГц на позу приходится 800 отсчётов.
import type { BodyStats } from './model';

export const HOP = 800;
export const WINDOW = 12 * HOP;
const SPECTRUM = 71 * 400 + 1024;
export const CONTEXT = SPECTRUM - 14 * HOP;

const f = Math.fround;
const reverse = Array.from({ length: 1024 }, (_, i) =>
  parseInt(i.toString(2).padStart(10, '0').split('').reverse().join(''), 2),
);
const cos = reverse.map((_, i) => Math.cos((-i * Math.PI) / 512)),
  sin = reverse.map((_, i) => Math.sin((-i * Math.PI) / 512));
export interface Condition {
  mel: Float32Array;
  turn: number[];
  remaining: number[];
  speaking: boolean;
}

export function createCondition(
  bank: Float32Array,
  stats: BodyStats,
): (first: number, segments: Segment[]) => Condition {
  if (bank.length !== 1024 + 80 * 513) throw Error('Invalid mel bank');
  const filters = Array.from({ length: 80 }, (_, i) => {
    const bins: [number, number][] = [];
    for (let j = 0; j <= 512; j++) {
      const weight = bank[1024 + i * 513 + j];
      if (weight) bins.push([j, weight]);
    }
    return bins;
  });

  function mel(pcm: Float32Array): Float32Array {
    const re = new Float64Array(1024),
      im = new Float64Array(1024);
    const out = new Float32Array(80 * 72);
    for (let t = 0; t < 72; t++) {
      im.fill(0);
      for (let i = 0; i < 1024; i++) re[reverse[i]] = f(pcm[400 * t + i] * bank[i]);
      for (let n = 2; n <= 1024; n *= 2) {
        const step = 1024 / n,
          half = n / 2;
        for (let base = 0; base < 1024; base += n) {
          for (let i = base, k = 0; i < base + half; i++, k += step) {
            const j = i + half,
              a = re[j] * cos[k] - im[j] * sin[k],
              b = im[j] * cos[k] + re[j] * sin[k];
            re[j] = re[i] - a;
            im[j] = im[i] - b;
            re[i] += a;
            im[i] += b;
          }
        }
      }
      for (let i = 0; i <= 512; i++) re[i] = f(Math.sqrt(re[i] ** 2 + im[i] ** 2));
      for (let i = 0; i < 80; i++) {
        let m = 0;
        for (const [j, w] of filters[i]) m += w * re[j];
        out[i * 72 + t] = f(f(Math.log(Math.max(f(m), 1e-5))) - stats.mel_mean) / stats.mel_std;
      }
    }
    return out;
  }

  return function condition(first: number, segments: Segment[]) {
    const mid = first + 6;
    if (!segments.some((s) => first >= s.start - 30 && first <= s.end + 45)) {
      const silence = (Math.log(1e-5) - stats.mel_mean) / stats.mel_std;
      return {
        turn: [2],
        remaining: [-0.5, 1],
        mel: new Float32Array(5760).fill(silence),
        speaking: false,
      };
    }
    const last = Math.max(...segments.map((s) => s.last));
    const start = (first - 14) * 800,
      pcm = new Float32Array(SPECTRUM);
    let turn = mid < last ? 1 : 2;
    for (const s of segments) {
      if (mid >= s.start && mid < s.end) turn = s.states[mid - s.start];
      const from = s.start * 800 - start;
      if (from < pcm.length && from + s.pcm.length > 0) {
        pcm.set(s.pcm.subarray(Math.max(0, -from), pcm.length - from), Math.max(0, from));
      }
    }
    return {
      turn: [turn],
      remaining: [Math.max(-0.5, Math.min(2, (last - first) / 120)), 1],
      mel: mel(pcm),
      speaking: turn < 2 || mid <= last + 8,
    };
  };
}

export interface Segment {
  start: number;
  end: number;
  last: number;
  pcm: Float32Array;
  states: number[];
}

export function segment(start: number, pcm: Float32Array, final = true): Segment {
  const count = Math.ceil(pcm.length / 800);
  const rms = Array.from({ length: count }, (_, i) => {
    let sum = 0;
    for (let j = i * 800; j < Math.min(pcm.length, i * 800 + 800); j++) sum += pcm[j] ** 2;
    return Math.sqrt(sum / 800);
  });
  const sorted = rms.slice().sort((a, b) => a - b),
    p = 0.95 * (count - 1),
    frac = p % 1;
  const gate = Math.max(
    0.004,
    0.08 * (sorted[Math.floor(p)] * (1 - frac) + sorted[Math.ceil(p)] * frac),
  );
  const states: number[] = rms.map((v) => (v > gate ? 0 : 1));
  for (let i = 0; i < count; ) {
    if (states[i] === 0) {
      i++;
      continue;
    }
    const begin = i;
    while (states[i] === 1) i++;
    if (i - begin < 6) states.fill(0, begin, i);
  }
  const last = states.lastIndexOf(0) + 1;
  if (final) states.fill(2, last);
  // До speechEnd тишина на конце доступного PCM — пауза. После клампа
  // оставшееся время равно [2, 1] у любого доступного окна.
  else return { start, end: start + count, last: start + count + 240, pcm, states };
  return { start, end: start + count, last: start + last, pcm, states };
}
