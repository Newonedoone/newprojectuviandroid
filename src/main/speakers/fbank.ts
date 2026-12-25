// ============================================
// KALDI FBANK — извлечение фич для спикерных эмбеддингов
// ============================================
// Модели WeSpeaker/3D-Speaker НЕ содержат feature extraction в ONNX-графе — на вход
// они ждут готовый лог-мел filterbank «как в Kaldi». Это его порт на TS, сверенный с
// препроцессингом WeSpeaker (wespeaker/bin/infer_onnx.py → torchaudio.compliance.kaldi.
// fbank) и kaldi-native-fbank (референс sherpa-onnx):
//   - волна в МАСШТАБЕ int16 (±32768), НЕ [-1,1] — см. decodeWavPcm16 ниже;
//   - кадр 25мс / шаг 10мс @16кГц (400/160 семплов), snip_edges (кадры только целые);
//   - remove_dc_offset, preemphasis 0.97, окно Хэмминга, dither 0 (инференс);
//   - FFT 512 → power-спектр → 80 треугольных мел-фильтров (шкала 1127·ln(1+f/700),
//     low 20 Гц, high = найквист) → log с floor'ом;
//   - CMN (вычитание среднего по времени) делает вызывающий (embedder) — как WeSpeaker.
// Любое расхождение с референсом даёт «мусорные» эмбеддинги при живом виде кода —
// поэтому параметры зафиксированы константами, а корректность проверяется separability-
// harness'ом на размеченных голосах.

/** Параметры фич — под VoxCeleb-модели WeSpeaker (не крутить без пересверки с моделью). */
export const FBANK_CONFIG = {
  sampleRate: 16000,
  frameLength: 400, // 25 мс
  frameShift: 160, // 10 мс
  fftSize: 512, // ближайшая степень двойки ≥ frameLength
  numBins: 80,
  lowFreqHz: 20,
  preemphasis: 0.97,
} as const;

const MEL_FLOOR = 1.1920928955078125e-7; // FLT_EPSILON — floor лог-энергии, как в Kaldi

/** Гц → мел по формуле Kaldi (1127·ln(1+f/700)). */
function hzToMel(hz: number): number {
  return 1127 * Math.log(1 + hz / 700);
}

/**
 * Треугольные мел-фильтры в пространстве FFT-бинов (как kaldi MelBanks): на каждый из
 * numBins фильтров — разреженный вектор весов по бинам 0..fftSize/2-1. Возвращаем
 * компактно: [startBin, weights[]] на фильтр, чтобы скалярное произведение не гулять
 * по нулям.
 */
function buildMelBanks(): Array<{ start: number; weights: Float32Array }> {
  const { sampleRate, fftSize, numBins, lowFreqHz } = FBANK_CONFIG;
  const numFftBins = fftSize / 2;
  const nyquist = sampleRate / 2;
  const melLow = hzToMel(lowFreqHz);
  const melHigh = hzToMel(nyquist);
  const melDelta = (melHigh - melLow) / (numBins + 1);
  const fftBinWidth = sampleRate / fftSize;

  const banks: Array<{ start: number; weights: Float32Array }> = [];
  for (let bin = 0; bin < numBins; bin++) {
    const left = melLow + bin * melDelta;
    const center = melLow + (bin + 1) * melDelta;
    const right = melLow + (bin + 2) * melDelta;
    let start = -1;
    const weights: number[] = [];
    for (let k = 0; k < numFftBins; k++) {
      const mel = hzToMel(k * fftBinWidth);
      if (mel <= left || mel >= right) {
        if (start >= 0 && mel >= right) break;
        continue;
      }
      const w = mel <= center ? (mel - left) / (center - left) : (right - mel) / (right - center);
      if (start < 0) start = k;
      weights.push(w);
    }
    banks.push({ start: Math.max(start, 0), weights: Float32Array.from(weights) });
  }
  return banks;
}

// Мел-банки и таблицы FFT неизменны — считаем один раз на процесс.
let melBanksCache: Array<{ start: number; weights: Float32Array }> | null = null;
let fftTablesCache: { cos: Float32Array; sin: Float32Array; rev: Uint16Array } | null = null;

/** Таблицы поворотов и bit-reversal для radix-2 FFT размера fftSize. */
function getFftTables(): { cos: Float32Array; sin: Float32Array; rev: Uint16Array } {
  if (fftTablesCache) return fftTablesCache;
  const n = FBANK_CONFIG.fftSize;
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const rev = new Uint16Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  fftTablesCache = { cos, sin, rev };
  return fftTablesCache;
}

/**
 * In-place radix-2 FFT (re/im длины fftSize). Итеративный Кули-Тьюки — без рекурсии
 * и аллокаций в цикле кадров.
 */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  const { cos, sin, rev } = getFftTables();
  for (let i = 0; i < n; i++) {
    const r = rev[i];
    if (r > i) {
      let t = re[i];
      re[i] = re[r];
      re[r] = t;
      t = im[i];
      im[i] = im[r];
      im[r] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const tre = re[j + half] * cos[k] - im[j + half] * sin[k];
        const tim = re[j + half] * sin[k] + im[j + half] * cos[k];
        re[j + half] = re[j] - tre;
        im[j + half] = im[j] - tim;
        re[j] += tre;
        im[j] += tim;
      }
    }
  }
}

/**
 * Лог-мел fbank всей реплики. `samples` — моно 16кГц в МАСШТАБЕ int16 (см. шапку).
 * Возвращает Float32Array (numFrames × 80, row-major) + число кадров. CMN здесь НЕ
 * применяется (см. embedder).
 */
export function computeFbank(samples: Float32Array): { feats: Float32Array; frames: number } {
  const { frameLength, frameShift, fftSize, numBins, preemphasis } = FBANK_CONFIG;
  const frames =
    samples.length >= frameLength ? 1 + Math.floor((samples.length - frameLength) / frameShift) : 0;
  const feats = new Float32Array(frames * numBins);
  if (frames === 0) return { feats, frames };

  const banks = (melBanksCache ??= buildMelBanks());
  const window = new Float32Array(frameLength);
  for (let i = 0; i < frameLength; i++) {
    window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (frameLength - 1)); // Хэмминг
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const power = new Float32Array(fftSize / 2);
  const frame = new Float32Array(frameLength);

  for (let f = 0; f < frames; f++) {
    const offset = f * frameShift;
    frame.set(samples.subarray(offset, offset + frameLength));

    // remove_dc_offset: вычесть среднее кадра.
    let mean = 0;
    for (let i = 0; i < frameLength; i++) mean += frame[i];
    mean /= frameLength;
    for (let i = 0; i < frameLength; i++) frame[i] -= mean;

    // Преэмфаза (kaldi: первый семпл — против самого себя).
    for (let i = frameLength - 1; i > 0; i--) frame[i] -= preemphasis * frame[i - 1];
    frame[0] -= preemphasis * frame[0];

    // Окно + zero-pad до fftSize.
    for (let i = 0; i < frameLength; i++) re[i] = frame[i] * window[i];
    re.fill(0, frameLength);
    im.fill(0);
    fft(re, im);

    // Power-спектр первых fftSize/2 бинов (как kaldi MelBanks: найквист не участвует).
    for (let k = 0; k < fftSize / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];

    // Мел-фильтры + log с floor'ом.
    const row = f * numBins;
    for (let b = 0; b < numBins; b++) {
      const { start, weights } = banks[b];
      let e = 0;
      for (let i = 0; i < weights.length; i++) e += power[start + i] * weights[i];
      feats[row + b] = Math.log(Math.max(e, MEL_FLOOR));
    }
  }
  return { feats, frames };
}

/**
 * Распаковать WAV (RIFF, PCM16 моно 16кГц — то, что шлёт renderer через `agent:utterance`)
 * в Float32Array В МАСШТАБЕ int16 (±32768): именно такой диапазон ждёт fbank WeSpeaker
 * (волна умножается на 1<<15 в референсном infer_onnx.py; мы просто не делим на 32768
 * при распаковке). Идём по RIFF-чанкам честно (не фикс-офсет 44): encodeWAV renderer'а
 * пишет стандартный заголовок, но лишняя устойчивость бесплатна. Бросает на не-PCM16.
 */
export function decodeWavPcm16(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44 || view.getUint32(0, false) !== 0x52494646 /* RIFF */) {
    throw new Error('not a RIFF/WAV file');
  }
  let sampleRate = 0;
  let bitsPerSample = 0;
  let channels = 0;
  let dataOffset = -1;
  let dataLength = 0;
  let pos = 12; // после RIFF + size + WAVE
  while (pos + 8 <= bytes.length) {
    const chunkId = view.getUint32(pos, false);
    const chunkSize = view.getUint32(pos + 4, true);
    if (chunkId === 0x666d7420 /* fmt */) {
      const format = view.getUint16(pos + 8, true);
      channels = view.getUint16(pos + 10, true);
      sampleRate = view.getUint32(pos + 12, true);
      bitsPerSample = view.getUint16(pos + 22, true);
      if (format !== 1 || bitsPerSample !== 16) {
        throw new Error(`unsupported WAV format (fmt=${format}, bits=${bitsPerSample})`);
      }
    } else if (chunkId === 0x64617461 /* data */) {
      dataOffset = pos + 8;
      dataLength = Math.min(chunkSize, bytes.length - dataOffset);
    }
    pos += 8 + chunkSize + (chunkSize & 1); // чанки выровнены по 2 байта
  }
  if (dataOffset < 0 || sampleRate === 0) throw new Error('WAV has no fmt/data chunk');

  const total = Math.floor(dataLength / 2);
  const perChannel = channels > 1 ? Math.floor(total / channels) : total;
  const samples = new Float32Array(perChannel);
  // Мультиканал на всякий случай сводим в моно усреднением (штатно приходит моно).
  for (let i = 0; i < perChannel; i++) {
    if (channels > 1) {
      let sum = 0;
      for (let c = 0; c < channels; c++) {
        sum += view.getInt16(dataOffset + (i * channels + c) * 2, true);
      }
      samples[i] = sum / channels;
    } else {
      samples[i] = view.getInt16(dataOffset + i * 2, true);
    }
  }
  return { samples, sampleRate };
}
