// ============================================
// AUDIO BUS — мост рендер ↔ когниция
// ============================================
// Единственный общий Web Audio граф между когнитивным слоем (System 2,
// воспроизведение TTS) и рендером (липсинк челюсти в avatar-engine). TTS пишет
// сюда звук; рендер читает отсюда уровень. Это шов, который позволяет System 2
// не знать про THREE/VRM: он трогает только этот модуль, никогда не рендерер.
// Рендер, в свою очередь, получает модуль как AvatarAudioProvider (см. экспорт
// audioBusProvider внизу) — сам движок про audio-bus тоже не знает.
//
// NOTE: микрофон (VAD) через эту шину НЕ идёт — звук микрофона уходит только в
// STT. Липсинк управляется исключительно собственным TTS-голосом аватара.

import type { SpeechPosition } from '../../../preload/speech-audio';
import { SpeechOutput } from './speech-output';
import type { AvatarAudioProvider, UserAttention } from './avatar-engine';

/** Форма чанка от TTS-адаптера: сырые байты + формат + частота дискретизации.
 * pcm — своя сборка AudioBuffer; mp3/wav — decodeAudioData (wav — Groq). */
export interface TTSAudioChunk {
  interactionStartedAt?: number;
  turnId: number;
  index: number;
  analyze?: boolean;
  data: ArrayBuffer;
  format: 'pcm' | 'mp3' | 'wav';
  sampleRate?: number;
}

let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let dataArray: Uint8Array<ArrayBuffer> | null = null;
let speaking = false;
let playEpoch = 0;
let speech: SpeechOutput | undefined;

// Одно поколение для ожидающих чанков и уже начатого resume/decode.
export function playbackEpoch(): number {
  return playEpoch;
}

export function finishSpeech(turnId: number): void {
  if (speech?.key.turnId === turnId) speech.finish();
}

export function speechPosition(): SpeechPosition | null {
  return speech?.position ?? null;
}

let fftSize = 256;

// Состояние gapless-очереди воспроизведения. `pending` считает запланированные,
// но не отыгранные чанки; `nextStartTime` — время AudioContext, в которое должен
// стартовать следующий чанк, чтобы соседние чанки шли встык без пауз. `drainers`
// — резолверы промисов, ждущих полного опустошения очереди.
let pending = 0;
let nextStartTime = 0;
let drainers: Array<() => void> = [];
// Активные (запланированные/играющие) источники — чтобы уметь оборвать их по
// stop() (Stop / barge-in). Источник добавляется при enqueue, удаляется в onended.
const activeSources = new Set<AudioBufferSourceNode>();

// Idle-suspend: когда очередь воспроизведения пустует дольше `idleSuspendMs`,
// AudioContext приостанавливается, чтобы системный аудио-демон (macOS
// coreaudiod) не жёг CPU в тишине. Без этого контекст навсегда остаётся в
// `running` после первой реплики и держит демон активным. Автоматически
// возобновляется на следующем enqueue(). С debounce (не сразу), чтобы короткий
// столл синтеза между gapless-чанками не дёргал suspend→resume. 0/null → никогда.
let idleSuspendMs = 0;
let suspendTimer: ReturnType<typeof setTimeout> | null = null;

// При старте и после опустошения очереди планируем первый фрагмент с запасом.
// Он сглаживает задержки между порциями PCM. Внутри непрерывной очереди
// фрагменты идут встык без дополнительной паузы. Ноль отключает запас.
let startupLeadMs = 0;

// Вызывается рендер-слоем один раз, чтобы analyser совпал с CONFIG.audio.fftSize.
export function configureAnalyser(size: number): void {
  fftSize = size;
}

// Ставится System 2 из COGNITIVE_CONFIG.audio.idleSuspendMs. 0/null отключает.
export function setIdleSuspendDelay(ms: number | null | undefined): void {
  idleSuspendMs = ms || 0;
}

// Ставится System 2 из COGNITIVE_CONFIG.audio.startupLeadMs. Запас перед стартом
// воспроизведения (джиттер-буфер для потокового PCM). 0/null отключает.
export function setStartupLead(ms: number | null | undefined): void {
  startupLeadMs = ms || 0;
}

function cancelIdleSuspend(): void {
  if (suspendTimer) {
    clearTimeout(suspendTimer);
    suspendTimer = null;
  }
}

function scheduleIdleSuspend(): void {
  if (!idleSuspendMs || !audioContext) return;
  cancelIdleSuspend();
  suspendTimer = setTimeout(() => {
    suspendTimer = null;
    // Suspend только если по-прежнему пусто и контекст running (никакой чанк
    // не проскочил за время debounce).
    if (audioContext && audioContext.state === 'running' && pending <= 0) {
      audioContext.suspend().catch(() => {
        /* ignore */
      });
    }
  }, idleSuspendMs);
}

function ensureContext(): AudioContext {
  if (!audioContext) {
    audioContext = new AudioContext();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = fftSize;
    analyser.smoothingTimeConstant = 0.4;
    dataArray = new Uint8Array(analyser.frequencyBinCount);
  }
  return audioContext;
}

// true, пока TTS «звучит» (в очереди/на воспроизведении есть звук).
export function isSpeaking(): boolean {
  return speaking;
}

// Пока есть запланированный звук, движок может использовать данные анализатора
// для липсинка. Во время пауз в самой записи рот должен закрываться.
export function isRealAudio(): boolean {
  return pending > 0;
}

// --- Внимание пользователя (обратное направление: когниция → рендер) ---------
// Обращается ли СЕЙЧАС пользователь к аватару — чтобы рендер сыграл микрореакцию
// «слушаю». Никакого аудио — только состояние; так audio-bus остаётся
// единственным швом без проброса микрофона. System 2 ставит флаги из VAD/PTT и
// фокуса чат-инпута.
let userVoice = false; // юзер говорит (VAD 'listening' / удержание PTT)
let userTyping = false; // у юзера фокус в поле чата

let chatWindowTyping = false;

// Сигналы на границах активности. Планировщик не читает PCM и не задерживает звук.
const activityListeners = new Set<() => void>();
export function onAudioActivity(listener: () => void): () => void {
  activityListeners.add(listener);
  return () => activityListeners.delete(listener);
}

function activityChanged(): void {
  for (const listener of activityListeners) {
    try {
      listener();
    } catch {
      console.warn('[AudioBus] Activity listener failed');
    }
  }
}

export function setUserSpeaking(v: boolean): void {
  userVoice = !!v;
  activityChanged();
}
export function setUserTyping(v: boolean): void {
  userTyping = !!v;
  activityChanged();
}
export function setChatWindowTyping(v: boolean): void {
  chatWindowTyping = !!v;
  activityChanged();
}

// 'voice' (сильнее) > 'chat' > 'none'. Маппинг в интенсивность реакции остаётся
// на стороне рендера (CONFIG.listen).
export function getUserAttention(): UserAttention {
  return userVoice ? 'voice' : userTyping || chatWindowTyping ? 'chat' : 'none';
}

// Заполнить и вернуть time-domain байты для липсинка, или null до первого
// воспроизведения (контекст ещё не создан).
export function getTimeDomainData(): Uint8Array | null {
  if (!analyser || !dataArray) return null;
  analyser.getByteTimeDomainData(dataArray);
  return dataArray;
}

// Поставить один синтезированный чанк в gapless-очередь. Принимает форму ответа
// TTS-адаптера: { data, format, sampleRate }. Чанки планируются встык в порядке
// вызова — подавай их в порядке проговаривания (оркестратор ждёт по-чанково).
// Резолвится когда чанк ЗАПЛАНИРОВАН (не когда отыграл), чтобы можно было сразу
// ставить следующий; реального конца ждать через whenDrained(). Весь звук идёт
// через analyser, так что липсинк не меняется.
export async function enqueue(chunk: TTSAudioChunk): Promise<void> {
  const { data, format, sampleRate } = chunk;
  const epoch = playEpoch;
  const ctx = ensureContext();
  // Идёт новый чанк — отменяем отложенный suspend и будим контекст.
  cancelIdleSuspend();
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
    if (epoch !== playEpoch) return;
  }

  let audioBuffer: AudioBuffer;
  try {
    audioBuffer =
      format === 'pcm' ? pcmToAudioBuffer(ctx, data, sampleRate) : await ctx.decodeAudioData(data);
  } catch (error) {
    if (epoch !== playEpoch) return;
    if (chunk.analyze) {
      // При потере части звука не строим вымышленную непрерывную шкалу.
      if (speech?.key.turnId === chunk.turnId) speech.abort();
      else window.electronAgent.speechAudio({ type: 'abort', turnId: chunk.turnId, playEpoch });
    }
    scheduleIdleSuspend();
    throw error;
  }
  if (epoch !== playEpoch) return;

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  if (analyser) source.connect(analyser);
  source.connect(ctx.destination);

  // Планируем от бегущего курсора. Если курсор в будущем (непрерывная очередь) —
  // встык, как и было. Если отстали (старт «с нуля» или underrun, курсор в прошлом)
  // — стартуем с запасом startupLeadMs: подушка-джиттер-буфер гасит холодный старт и
  // опоздавшие фрагменты PCM-потока, чтобы первый звук не уходил без запаса.
  const now = ctx.currentTime;
  const when = nextStartTime > now ? nextStartTime : now + startupLeadMs / 1000;
  source.onended = (): void => {
    if (!activeSources.delete(source)) return;
    pending--;
    if (pending <= 0) {
      pending = 0;
      speaking = false;
      activityChanged();
      const fns = drainers;
      drainers = [];
      fns.forEach((fn) => fn());
      // Очередь опустела → дать контексту (и coreaudiod) уснуть после паузы.
      scheduleIdleSuspend();
    }
  };
  if (epoch !== playEpoch) return;
  source.start(when);
  if (chunk.interactionStartedAt !== undefined) {
    // Время до запланированного старта первой порции, включая запас на буферизацию.
    const delay = Date.now() - chunk.interactionStartedAt + (when - now) * 1000;
    console.info(`[LATENCY] Avatar interaction to scheduled audio: ${Math.round(delay)}ms`);
  }
  nextStartTime = when + audioBuffer.duration;
  pending++;
  speaking = true;
  activeSources.add(source);
  if (pending === 1) activityChanged();
  // Анализ включается только при подписке на звук в main.
  if (chunk.analyze && epoch === playEpoch) {
    try {
      if (speech?.key.turnId !== chunk.turnId) {
        speech?.dispose();
        speech = new SpeechOutput(
          { turnId: chunk.turnId, playEpoch },
          ctx,
          window.electronAgent.speechAudio,
        );
      }
      speech.schedule(chunk.index, when, audioBuffer, format === 'pcm');
    } catch {
      speech?.abort();
    }
  }
}

// Оборвать всё воспроизведение немедленно (Stop / barge-in): остановить все
// запланированные источники, обнулить очередь и разбудить ждущих whenDrained.
export function stop(): void {
  playEpoch++;
  if (speech) {
    speech.dispose();
    speech = undefined;
  }
  cancelIdleSuspend();
  for (const src of activeSources) {
    // Снимаем onended (иначе он дёрнет drain-логику на каждый stop) и глушим.
    src.onended = null;
    try {
      src.stop();
    } catch {
      /* источник мог ещё не стартовать — игнор */
    }
  }
  activeSources.clear();
  pending = 0;
  nextStartTime = 0;
  speaking = false;
  activityChanged();
  const fns = drainers;
  drainers = [];
  fns.forEach((fn) => fn());
  scheduleIdleSuspend();
}

// Резолвится, когда очередь воспроизведения полностью опустела.
export function whenDrained(): Promise<void> {
  if (pending <= 0) return Promise.resolve();
  return new Promise((resolve) => drainers.push(resolve));
}

// Собрать AudioBuffer из сырого 16-bit signed LE mono PCM (формат `pcm` TTS
// OpenRouter). Без decodeAudioData — тому нужен контейнер, а это голые сэмплы.
function pcmToAudioBuffer(
  ctx: AudioContext,
  arrayBuffer: ArrayBuffer,
  sampleRate?: number,
): AudioBuffer {
  // Int16Array требует чётной длины в байтах; лишний хвостовой байт отбрасываем.
  const usable = arrayBuffer.byteLength & ~1;
  const pcm = new Int16Array(arrayBuffer, 0, usable / 2);
  const buf = ctx.createBuffer(1, Math.max(pcm.length, 1), sampleRate || 24000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  return buf;
}

// Модуль как источник звука/внимания для рендер-движка: ровно тот интерфейс,
// который ждёт avatar-engine (инжектируется на Home при создании движка).
export const audioBusProvider: AvatarAudioProvider = {
  isSpeaking,
  isRealAudio,
  getTimeDomainData,
  getSpeechPosition: speechPosition,
  getUserAttention,
  configureAnalyser,
};
