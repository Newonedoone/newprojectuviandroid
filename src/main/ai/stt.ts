// ============================================
// STT ADAPTER — транскрипция (main)
// ============================================
// Провайдера выбираем в активном профиле. С микрофона приходят WAV-байты,
// для вложений чата, мессенджеров и API формат подсказывают MIME-тип и имя файла.
//
// По умолчанию отправляем multipart на /audio/transcriptions. Для остальных
// форматов transcribe выбирает адаптер по kind.
// - OpenRouter принимает JSON с base64 в input_audio и отдельным полем format.
// - ElevenLabs Scribe использует model_id и необязательный language_code.
// - Deepgram /v1/listen принимает байты аудио в теле запроса. Для multipart
//   и base64 сервис возвращал 400. Модель и язык передаём в строке запроса.
// - xAI /v1/stt принимает файл последним полем формы, без параметра model.
// - Alibaba использует chat/completions. В input_audio.data нужен полный
//   data URL с MIME-типом. Один base64 приводил к ошибке «URL not valid».
// - Fish Audio /v1/asr ждёт файл в поле audio. Параметр model не передаём.

import { net } from 'electron';
import {
  ELEVENLABS_BASE_URL,
  resolveApiKey,
  resolveBaseURL,
  type DeepgramProvider,
  type ElevenLabsProvider,
  type FishAudioProvider,
  type ProviderConfig,
  type XaiProvider,
} from '../modules/types';
import { requireProvider, openRouterAttribution } from './provider';

/**
 * Для вложений определяем формат по MIME-типу и расширению файла.
 * Запись с микрофона приходит в WAV без дополнительных метаданных.
 */
export interface AudioMeta {
  mimeType?: string;
  fileName?: string;
}

// audioBytes: аудио-контейнер — по умолчанию WAV (16-bit PCM @16kHz) из renderer, для голосовых
// мессенджеров формат задаёт meta. Возвращает распознанный текст (может быть пустым).
// Бросает на HTTP-ошибке и на нераспознанном формате (openrouter-ветка).
// signal — отмена летящего запроса (спекулятивный ранний STT).
export async function transcribe(
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const provider = requireProvider('stt');

  let text: string;
  if (provider.kind === 'openrouter') {
    text = await transcribeOpenRouter(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'elevenlabs') {
    text = await transcribeElevenLabs(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'groq') {
    // Groq (whisper): OpenAI-совместимый multipart, baseURL резолвится kind'ом.
    text = await transcribeMultipart(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'mistral') {
    // Mistral (Voxtral): стандартный OpenAI multipart /audio/transcriptions.
    text = await transcribeMultipart(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'together') {
    // Together (whisper/parakeet): стандартный OpenAI multipart /audio/transcriptions.
    text = await transcribeMultipart(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'deepgram') {
    text = await transcribeDeepgram(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'xai') {
    text = await transcribeXai(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'openai') {
    // OpenAI принимает multipart-форму.
    text = await transcribeMultipart(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'alibaba') {
    text = await transcribeAlibaba(provider, audioBytes, meta, signal);
  } else if (provider.kind === 'fishaudio') {
    text = await transcribeFishAudio(provider, audioBytes, meta, signal);
  } else {
    text = await transcribeMultipart(provider, audioBytes, meta, signal);
  }

  return text.trim();
}

// Токен формата аудио: перечень OpenRouter Audio Inputs (wav/mp3/flac/m4a/ogg/webm/aac); он же —
// расширение имени файла в multipart-ветках. Сначала mime (без параметров), затем расширение
// имени. null ⇒ формат не распознан (голосовые Telegram/Discord — audio/ogg, сюда не попадают).
function audioFormat(meta?: AudioMeta): string | null {
  if (!meta || (!meta.mimeType && !meta.fileName)) return 'wav'; // микрофонный путь
  const byMime: Record<string, string> = {
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/webm': 'webm',
  };
  const mime = meta.mimeType?.split(';')[0].trim().toLowerCase();
  if (mime && byMime[mime]) return byMime[mime];
  const byExt: Record<string, string> = {
    wav: 'wav',
    mp3: 'mp3',
    mpga: 'mp3',
    ogg: 'ogg',
    oga: 'ogg',
    opus: 'ogg',
    flac: 'flac',
    m4a: 'm4a',
    mp4: 'm4a',
    aac: 'aac',
    webm: 'webm',
  };
  const ext = meta.fileName?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return (ext && byExt[ext]) || null;
}

// Собрать file-часть multipart: байты из IPC/скачивания типизированы Uint8Array<ArrayBufferLike>
// и не годятся под BlobPart напрямую — копируем в свежий ArrayBuffer. Имя файла существенно:
// провайдеры определяют формат по расширению.
function audioFilePart(audioBytes: Uint8Array, meta?: AudioMeta): { blob: Blob; name: string } {
  const ab = new ArrayBuffer(audioBytes.byteLength);
  new Uint8Array(ab).set(audioBytes);
  const blob = new Blob([ab], { type: meta?.mimeType || 'audio/wav' });
  const name = meta?.fileName || `audio.${audioFormat(meta) ?? 'bin'}`;
  return { blob, name };
}

// OpenRouter: JSON с base64-аудио в input_audio; format обязателен и перечислим.
async function transcribeOpenRouter(
  provider: ProviderConfig,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const format = audioFormat(meta);
  if (!format) {
    // Честная ошибка лучше мислейбла: на неверный format провайдер ответит невнятно.
    throw new Error(`unsupported audio format (${meta?.mimeType ?? meta?.fileName ?? 'unknown'})`);
  }
  const base64Audio = Buffer.from(audioBytes).toString('base64');
  const res = await net.fetch(`${resolveBaseURL(provider)}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resolveApiKey(provider)}`,
      'Content-Type': 'application/json',
      ...openRouterAttribution(provider),
    },
    body: JSON.stringify({
      model: provider.model,
      input_audio: { data: base64Audio, format },
      ...(provider.language ? { language: provider.language } : {}),
    }),
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}

// ElevenLabs Scribe (нативно, без SDK — как и TTS-путь): свой эндпоинт
// /v1/speech-to-text, заголовок xi-api-key, multipart с полями file + model_id
// (+ опц. language_code). STT здесь one-shot (VAD отдаёт законченную реплику),
// стриминга нет — поэтому обычный net.fetch, как у openai-ветки. Ответ Scribe —
// JSON с полем `text` (плюс words[]/language_code, нам не нужны).
async function transcribeElevenLabs(
  provider: ElevenLabsProvider,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  const { blob, name } = audioFilePart(audioBytes, meta);
  form.append('file', blob, name);
  form.append('model_id', provider.model);
  if (provider.language) form.append('language_code', provider.language);

  const res = await net.fetch(`${ELEVENLABS_BASE_URL}/v1/speech-to-text`, {
    method: 'POST',
    headers: { 'xi-api-key': provider.apiKey },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}

// Deepgram: POST /v1/listen с СЫРЫМИ байтами аудио в теле (НЕ multipart и НЕ
// base64 — обе формы дают 400, живые грабли из их обсуждений). Content-Type —
// mime аудио (для микрофонного пути — audio/wav), параметры — в query:
// model (nova-3/nova-2 или canonical nova-3-general), language (пусто = дефолт
// модели en; авто-детекта у пустого значения НЕТ — форма честно предупреждает),
// smart_format (числа/даты в читаемый вид). Заголовок — `Token`, не Bearer.
async function transcribeDeepgram(
  provider: DeepgramProvider,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const params = new URLSearchParams({ model: provider.model, smart_format: 'true' });
  if (provider.language) params.set('language', provider.language);

  // Свежий ArrayBuffer: байты из IPC типизированы Uint8Array<ArrayBufferLike> и
  // не годятся в BodyInit напрямую (та же причина, что в audioFilePart).
  const body = new ArrayBuffer(audioBytes.byteLength);
  new Uint8Array(body).set(audioBytes);

  const res = await net.fetch(`${resolveBaseURL(provider)}/v1/listen?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${provider.apiKey}`,
      'Content-Type': meta?.mimeType || 'audio/wav',
    },
    body,
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
  };
  return data.results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
}

// xAI: POST /v1/stt — multipart БЕЗ параметра model (эндпоинт model-less);
// требование wire: поле file — ПОСЛЕДНЕЕ в форме (порядок append сохраняется).
// Контейнерные форматы (wav/mp3/ogg…) автодетектятся по файлу. Ответ — JSON с
// верхнеуровневым `text` (words/channels нам не нужны).
async function transcribeXai(
  provider: XaiProvider,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  if (provider.language) form.append('language', provider.language);
  const { blob, name } = audioFilePart(audioBytes, meta);
  form.append('file', blob, name); // строго последним полем
  const res = await net.fetch(`${resolveBaseURL(provider)}/stt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${provider.apiKey}` },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}

// Alibaba (qwen3-asr-flash): compatible-mode chat/completions, аудио одной
// user-репликой с `input_audio`, data — data-URL (см. шапку). Язык модель
// детектит сама (провайдерского параметра в compatible-mode нет — поле language
// формы игнорируется); заодно в message.annotations приезжают язык/эмоция,
// нам они пока не нужны. Кап qwen3-asr-flash — 10 МБ / 5 мин на запрос,
// наши VAD-реплики на порядки короче.
async function transcribeAlibaba(
  provider: ProviderConfig,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const mime = meta?.mimeType?.split(';')[0].trim().toLowerCase() || 'audio/wav';
  const dataUrl = `data:${mime};base64,${Buffer.from(audioBytes).toString('base64')}`;
  const res = await net.fetch(`${resolveBaseURL(provider)}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resolveApiKey(provider)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: provider.model,
      messages: [
        { role: 'user', content: [{ type: 'input_audio', input_audio: { data: dataUrl } }] },
      ],
    }),
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content || '';
}

// Язык для Fish Audio необязателен. Без него сервис определяет язык сам.
async function transcribeFishAudio(
  provider: FishAudioProvider,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  const { blob, name } = audioFilePart(audioBytes, meta);
  form.append('audio', blob, name);
  if (provider.language) form.append('language', provider.language);
  const res = await net.fetch(`${resolveBaseURL(provider)}/v1/asr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${provider.apiKey}` },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}

// Стандартный OpenAI-совместимый multipart/form-data (file + model [+ language]).
// Content-Type НЕ выставляем вручную — net.fetch сам проставит boundary для FormData.
async function transcribeMultipart(
  provider: ProviderConfig,
  audioBytes: Uint8Array,
  meta?: AudioMeta,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  const { blob, name } = audioFilePart(audioBytes, meta);
  form.append('file', blob, name);
  form.append('model', provider.model);
  if (provider.language) form.append('language', provider.language);

  const key = resolveApiKey(provider);
  const res = await net.fetch(`${resolveBaseURL(provider)}/audio/transcriptions`, {
    method: 'POST',
    headers: key ? { Authorization: `Bearer ${key}` } : undefined,
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`STT ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return data.text || '';
}
