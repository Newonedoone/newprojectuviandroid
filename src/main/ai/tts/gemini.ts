// ============================================
// TTS ADAPTER — Google Gemini TTS (gemini-3.8-flash[-lite]-tts) (main)
// ============================================
// POST {GEMINI_NATIVE_BASE_URL}/
// interactions — Interactions API, ключ заголовком `x-goog-api-key`. OpenAI-
// прослойка /v1beta/openai аудио не умеет (/audio/speech → 404), а legacy
// generateContent для TTS отвечает плавающими 404 с пустым телом — поэтому только
// Interactions.
//
// `stream: true` + `response_format audio/l16` → SSE: события `step.delta` несут
// base64 PCM s16le 24 кГц mono в `delta.data` (первый звук ~1.3–1.5 с у lite на
// холодном соединении, поток обгоняет воспроизведение). ⚠️ Ошибки (лимит free
// tier и пр.) приходят ВНУТРИ потока событием `error` при HTTP 200 — без их
// разбора синтез молча вернул бы тишину; бросаем, и ошибку покажет штатная
// модалка пайплайна. One-shot и стрим-путь ходят одним SSE-wire
// (приём alibaba.ts).
//
// `format` провайдера форсится в 'pcm' при нормализации (moduleExtras), голос —
// обязательное поле voice (30 классических мультиязычных — пресеты в
// model-catalog.ts).

import { net } from 'electron';
import { GEMINI_NATIVE_BASE_URL, type GeminiProvider } from '../../modules/types';
import type { TTSResult } from './index';
import { PcmFragmenter } from './stream-util';

// Частота PCM-вывода задаём сами в response_format; 24000 Гц (=дефолт audio-bus).
const PCM_SAMPLE_RATE = 24000;

// Защитный кап текста на запрос (наши чанки — предложения, много короче;
// лимит модели — 8192 входных токена): обрезка хвоста лучше, чем 400 на весь чанк.
const MAX_TEXT_CHARS = 2000;

// Общий POST синтеза (всегда SSE — см. шапку).
async function postSpeech(
  provider: GeminiProvider,
  text: string,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const res = await net.fetch(`${GEMINI_NATIVE_BASE_URL}/interactions`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': provider.apiKey,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model: provider.model,
      input: [
        {
          type: 'user_input',
          content: [{ type: 'text', text: text.slice(0, MAX_TEXT_CHARS) }],
        },
      ],
      response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: PCM_SAMPLE_RATE },
      generation_config: { speech_config: [{ voice: provider.voice }] },
      stream: true,
    }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini TTS ${res.status}: ${errText}`);
  }
  return res;
}

// Прочитать SSE-поток и скормить декодированные PCM-байты потребителю. Строки
// события могут рваться между read'ами — копим хвост в буфере TextDecoder'а.
// Событие с полем `error` (SSE `event: error`) — бросаем с сообщением провайдера.
async function consumeSse(res: Response, onPcm: (bytes: Uint8Array) => void): Promise<void> {
  if (!res.body) throw new Error('Gemini TTS: empty response body');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    let event: unknown;
    try {
      event = JSON.parse(trimmed.slice(5).trim());
    } catch {
      return; // служебные строки ([DONE]) и рваные куски — не наши данные
    }
    const { error, delta } = event as {
      error?: { message?: string; code?: string | number };
      delta?: { type?: string; data?: string };
    };
    if (error) {
      throw new Error(`Gemini TTS: ${error.message ?? JSON.stringify(error)}`);
    }
    if (delta?.type === 'audio' && delta.data) onPcm(Buffer.from(delta.data, 'base64'));
  };
  try {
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
  } catch (e) {
    // Ошибка из потока — отпускаем соединение, не дочитывая хвост.
    void reader.cancel().catch(() => {});
    throw e;
  }
}

// One-shot (speak()/блокирующий путь): собрать все PCM-чанки в цельные байты.
export async function synthesizeGemini(
  provider: GeminiProvider,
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
export async function streamGeminiSse(
  provider: GeminiProvider,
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
