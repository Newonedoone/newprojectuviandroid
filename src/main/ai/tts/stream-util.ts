// ============================================
// TTS — чтение аудиопотока в main
// ============================================
// Общая логика «читать поток байтов и эмитить аудио-фрагменты по мере прихода».
// Источник потока — `ReadableStream<Uint8Array>`: и Electron `net.fetch` (openai/
// local), и официальный ElevenLabs SDK (`convert`/`stream`) отдают именно его.
//
//   pcm → эмитим фрагменты по мере чтения, ВЫРАВНИВАЯ по 2 байта (16-bit сэмплы) и
//         накапливая до minChunkBytes — иначе на каждый read плодились бы микро-чанки/
//         AudioBufferSource, а нечётный хвостовой байт в audio-bus (`& ~1`) сдвинул бы
//         все последующие сэмплы → шум.
//   mp3/wav → частичные кадры/обрезанный RIFF надёжно не декодятся → копим тело
//         целиком и эмитим один раз (wav появился ради Groq).

import type { TTSFormat } from '../../modules/types';
import type { TTSResult } from './index';

// Склеить список байтовых кусков в один Uint8Array.
function concatBytes(parts: Uint8Array[], total?: number): Uint8Array {
  const len = total ?? parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// Аккумулятор сырых pcm-байтов: копит до minBytes, эмитит выровненные по 2 байта
// блоки, переносит нечётный «хвост» в следующий фрагмент. flush() досылает остаток.
export class PcmFragmenter {
  private parts: Uint8Array[] = [];
  private len = 0;

  constructor(
    private readonly sampleRate: number,
    private readonly minBytes: number,
    private readonly emit: (frag: TTSResult) => void,
  ) {}

  write(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    this.parts.push(bytes);
    this.len += bytes.length;
    if (this.len >= this.minBytes) this.drain(false);
  }

  flush(): void {
    this.drain(true);
  }

  private drain(final: boolean): void {
    if (this.len === 0) return;
    const merged = concatBytes(this.parts, this.len);
    this.parts = [];
    this.len = 0;
    const usable = merged.length & ~1; // чётная часть = целое число 16-bit сэмплов
    if (usable > 0) {
      // subarray-вьюха: renderer (enqueueAudio) копирует ровно byteLength → безопасно.
      this.emit({ data: merged.subarray(0, usable), format: 'pcm', sampleRate: this.sampleRate });
    }
    if (!final && usable < merged.length) {
      // нечётный хвостовой байт — в следующий фрагмент (не теряем и не сдвигаем поток).
      const tail = merged.subarray(usable);
      this.parts.push(tail);
      this.len = tail.length;
    }
    // final: одинокий хвостовой байт (если есть) отбрасываем — неполный сэмпл, и
    // переносить его уже некуда; потеря < 1 сэмпла на предложение неслышна.
  }
}

/**
 * Прочитать `ReadableStream<Uint8Array>` и эмитить аудио-фрагменты. Для pcm —
 * прогрессивно (выравнивание + микро-буфер minChunkBytes); для mp3/wav — целиком
 * одним фрагментом. `reader.read()` отклоняется при abort (Stop/таймаут) —
 * исключение пробрасывается наверх (сессия пометит чанк ошибочным и пропустит).
 */
export async function consumeStream(
  body: ReadableStream<Uint8Array>,
  format: TTSFormat,
  sampleRate: number,
  minChunkBytes: number,
  onFragment: (frag: TTSResult) => void,
): Promise<void> {
  const reader = body.getReader();
  if (format !== 'pcm') {
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length) parts.push(value);
    }
    onFragment({ data: concatBytes(parts), format });
    return;
  }

  const fragmenter = new PcmFragmenter(sampleRate, minChunkBytes, onFragment);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length) fragmenter.write(value);
  }
  fragmenter.flush();
}

/**
 * Прочитать тело HTTP-ответа TTS (Electron `net.fetch`) и эмитить фрагменты. Если
 * тело не поток (`res.body` пуст) — читаем целиком (фолбэк = one-shot).
 */
export async function consumeBody(
  res: Response,
  format: TTSFormat,
  sampleRate: number,
  minChunkBytes: number,
  onFragment: (frag: TTSResult) => void,
): Promise<void> {
  if (!res.body) {
    const data = new Uint8Array(await res.arrayBuffer());
    onFragment(format === 'pcm' ? { data, format, sampleRate } : { data, format });
    return;
  }
  await consumeStream(res.body, format, sampleRate, minChunkBytes, onFragment);
}

// При проверке потокового синтеза можно включить строку диагностики для каждой
// фразы. В локальных замерах первые байты приходили через 400–550 мс у OpenAI,
// 670–1190 мс через OpenRouter, 160 мс у ElevenLabs при прогретом соединении,
// 280–350 мс у Deepgram и 620–910 мс у xAI.
const TTS_STREAM_LOG = false;

/**
 * Время измеряем от начала запроса (t0). Метка headers означает получение
 * заголовков, first fragment — первую выдачу из consumeBody с учётом
 * накопления minChunkBytes для PCM. Если она заметно раньше total,
 * воспроизведение можно начать до завершения синтеза. Для MP3 и WAV
 * фрагмент всегда один, поэтому сравниваем только общее время.
 */
export async function consumeBodyLogged(
  label: string,
  t0: number,
  res: Response,
  format: TTSFormat,
  sampleRate: number,
  minChunkBytes: number,
  onFragment: (frag: TTSResult) => void,
): Promise<void> {
  if (!TTS_STREAM_LOG) {
    return consumeBody(res, format, sampleRate, minChunkBytes, onFragment);
  }
  const tHeaders = Date.now();
  let fragments = 0;
  let bytes = 0;
  let tFirst = 0;
  await consumeBody(res, format, sampleRate, minChunkBytes, (frag) => {
    if (!fragments) tFirst = Date.now();
    fragments += 1;
    bytes += frag.data.length;
    onFragment(frag);
  });
  console.log(
    `[TTS] stream ${label} (${format}): headers ${tHeaders - t0}ms | first fragment ${tFirst ? tFirst - t0 : 0}ms | ` +
      `total ${Date.now() - t0}ms | fragments ${fragments}, ${Math.round(bytes / 1024)} KB`,
  );
}

/** Полностью вычитать поток в один Uint8Array (для one-shot пути). */
export async function readAllStream(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length) parts.push(value);
  }
  return concatBytes(parts);
}
