// ============================================
// TTS ADAPTER — Alibaba Cloud / DashScope qwen3-tts (main)
// ============================================
// POST {ALIBABA_NATIVE_BASE_URL}/services/aigc/multimodal-generation/
// generation, JSON-тело `{model, input: {text, voice}}`, Bearer-ключ. Заголовок
// `X-DashScope-SSE: enable` включает НАСТОЯЩИЙ стрим: события SSE несут base64
// PCM s16le 24 кГц mono в `output.audio.data` (TTFB первого аудио-чанка ~1.2 с);
// финальное событие дублирует всё OSS-URL'ом wav — он нам не нужен. Без SSE
// эндпоинт отдаёт только URL готового файла (второй запрос + хуже TTFA) —
// поэтому и one-shot, и стрим-путь ходят одним SSE-wire.
//
// ⚠️ qwen3-tts-flash кладёт
// в начало ПЕРВОГО аудио-события каждого запроса WAV-заголовок (RIFF/WAVE с
// потоковыми размерами 0x7fffff…), дальше — голый PCM. Сыгранный как звук, он
// давал резкий щелчок в начале каждого предложения; срезаем его в consumeSse
// (instruct-flash присылала голый PCM — без заголовка байты идут как есть).
//
// `format` провайдера форсится в 'pcm' при нормализации (moduleExtras), голос —
// обязательное поле voice (список фиксированный документированный — пресеты в
// model-catalog.ts).

import { net } from 'electron';
import { ALIBABA_NATIVE_BASE_URL, type AlibabaProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { PcmFragmenter } from './stream-util';

// Частота PCM-вывода qwen3-tts фиксирована wire'ом: 24000 Гц (=дефолт audio-bus).
const PCM_SAMPLE_RATE = 24000;

// Защитный кап текста на запрос (наши чанки — предложения, много короче):
// обрезка хвоста лучше, чем 400 на весь чанк.
const MAX_TEXT_CHARS = 2000;

// Общий POST синтеза (всегда SSE — см. шапку).
async function postSpeech(
  provider: AlibabaProvider,
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const res = await net.fetch(
    `${ALIBABA_NATIVE_BASE_URL}/services/aigc/multimodal-generation/generation`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
        'X-DashScope-SSE': 'enable',
      },
      body: JSON.stringify({
        model: provider.model,
        input: { text: text.slice(0, MAX_TEXT_CHARS), voice: provider.voice },
      }),
      signal,
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Alibaba TTS ${res.status}: ${errText}`);
  }
  return res;
}

// Кап на ожидание конца WAV-заголовка: реальный — 44 байта, первое событие несёт
// ~15 КБ; не дождались `data` за столько байт — значит, это не заголовок.
const MAX_WAV_HEADER_BYTES = 4096;

// Сколько байт в начале потока занимает WAV-заголовок: 0 — заголовка нет,
// `null` — похоже на заголовок, но секция `data` ещё не пришла (копить дальше).
// По RIFF-секциям идём честно, не фикс-офсетом 44 (бывают LIST и пр.) — как
// decodeWavPcm16 в speakers/fbank.ts. Формат из `fmt ` сверяем с ожидаемым PCM.
function wavHeaderLength(bytes: Buffer): number | null {
  if (bytes.length < 12) {
    // Слишком мало байт, чтобы решить: начало совпадает с 'RIFF' — ждём ещё.
    const prefix = Buffer.from('RIFF').subarray(0, bytes.length);
    return prefix.equals(bytes.subarray(0, 4)) ? null : 0;
  }
  const isWav =
    bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE';
  if (!isWav) return 0;
  let pos = 12; // после RIFF + size + WAVE
  while (pos + 8 <= bytes.length) {
    const id = bytes.toString('latin1', pos, pos + 4);
    const size = bytes.readUInt32LE(pos + 4);
    if (id === 'data') return pos + 8;
    if (id === 'fmt ' && pos + 24 <= bytes.length) {
      const channels = bytes.readUInt16LE(pos + 10);
      const sampleRate = bytes.readUInt32LE(pos + 12);
      const bits = bytes.readUInt16LE(pos + 22);
      if (channels !== 1 || sampleRate !== PCM_SAMPLE_RATE || bits !== 16) {
        console.warn(
          `[TTS] Alibaba stream header: ${channels} ch, ${sampleRate} Hz, ${bits}-bit — expected mono ${PCM_SAMPLE_RATE} Hz 16-bit`,
        );
      }
    }
    pos += 8 + size + (size & 1); // секции выровнены по чётной границе
  }
  return null;
}

// Прочитать SSE-поток и скормить декодированные PCM-байты потребителю. Строки
// события могут рваться между read'ами — копим хвост в буфере TextDecoder'а.
async function consumeSse(res: Response, onPcm: (bytes: Uint8Array) => void): Promise<void> {
  if (!res.body) throw new Error('Alibaba TTS: empty response body');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // Начало аудио, пока не ясно, есть ли в нём WAV-заголовок; null — уже ясно,
  // дальше байты идут потребителю напрямую. Хвост без `data` в конце потока —
  // недошедший заголовок, звука в нём нет — отбрасываем.
  let head: Buffer | null = Buffer.alloc(0);
  const pushAudio = (bytes: Buffer): void => {
    if (head === null) {
      onPcm(bytes);
      return;
    }
    const start = Buffer.concat([head, bytes]);
    const skip = wavHeaderLength(start);
    if (skip === null && start.length <= MAX_WAV_HEADER_BYTES) {
      head = start;
      return;
    }
    head = null;
    const pcm = start.subarray(skip ?? 0);
    if (pcm.length > 0) onPcm(pcm);
  };
  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    let event: unknown;
    try {
      event = JSON.parse(trimmed.slice(5).trim());
    } catch {
      return; // служебные/рваные строки — не наши данные
    }
    const audio = (event as { output?: { audio?: { data?: string } } }).output?.audio;
    if (audio?.data) pushAudio(Buffer.from(audio.data, 'base64'));
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? ''; // последняя строка может быть неполной
    for (const line of lines) handleLine(line);
  }
  buffer += decoder.decode();
  if (buffer) handleLine(buffer);
}

// One-shot (speak()/блокирующий путь): собрать все PCM-чанки в цельные байты.
export async function synthesizeAlibaba(
  provider: AlibabaProvider,
  text: string,
  signal?: AbortSignal,
): Promise<TTSResult> {
  const res = await postSpeech(provider, text, signal);
  const parts: Uint8Array[] = [];
  let total = 0;
  await consumeSse(res, (bytes) => {
    parts.push(bytes);
    total += bytes.length;
  });
  const data = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    data.set(p, offset);
    offset += p.length;
  }
  return { data, format: 'pcm', sampleRate: PCM_SAMPLE_RATE };
}

// SSE-стрим (стриминговая TtsSession): PCM-фрагменты уходят по мере синтеза
// через штатный PcmFragmenter (выравнивание по сэмплу + микро-буфер).
export async function streamAlibabaSse(
  provider: AlibabaProvider,
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
  minChunkBytes: number,
): Promise<void> {
  const res = await postSpeech(provider, text, signal);
  const fragmenter = new PcmFragmenter(PCM_SAMPLE_RATE, minChunkBytes, onFragment);
  await consumeSse(res, (bytes) => fragmenter.write(bytes));
  fragmenter.flush();
}
