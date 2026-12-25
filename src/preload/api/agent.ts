import { ipcRenderer } from 'electron';
import type { AvatarInteraction } from '../avatar-interaction';
import type { SpeechMessage, SpeechPosition } from '../speech-audio';

// Агентский оркестратор (зеркало src/main/ipc/agent.ts + agent/orchestrator.ts,
// домен `agent:`). Мозг живёт в main; этот клиент (окно Home) шлёт команды и
// подписывается на события одного хода (`agent:event`). Типы самодостаточны
// (renderer не импортирует src/main) и структурно повторяют TurnEvent в main —
// при правке контракта держать в синхроне.

/** Фаза хода (renderer домешивает локальный micState). */
export type TurnPhase = 'idle' | 'transcribing' | 'thinking' | 'speaking';

/**
 * Доступность модуля пайплайна (тристейт): active / disabled (выключен
 * свитчером на карточке Modules) / not-configured (нет активного провайдера).
 */
export type ModuleAvailability = 'active' | 'disabled' | 'not-configured';

/** Источник реплики. */
export type MessageVia = 'text' | 'voice' | 'interaction';

/** Источник захвата голосовой реплики (тег для wake-word гейта). */
export type UtteranceSource = 'always' | 'ptt' | 'oneshot';

/**
 * Метаданные реплики — расширяемый payload per-utterance сигналов (объект, а не
 * позиционный аргумент — будущие поля не ломают контракт). Гейтится в main только
 * `source: 'always'`; отсутствие/невалидность тега = «явный жест» (не гейтить).
 */
export interface UtteranceMeta {
  source: UtteranceSource;
  /** id спекулятивного STT-запроса сегмента — main заберёт его транскрипт. */
  prefetchId?: string;
}

/** Один синтезированный чанк для воспроизведения в audio-bus (wav — Groq). */
export interface AgentAudioChunk {
  interactionStartedAt?: number;
  data: Uint8Array;
  format: 'pcm' | 'mp3' | 'wav';
  sampleRate?: number;
  turnId: number;
  index: number;
  analyze?: boolean;
}

/** Статус вызова инструмента для чипа в UI. */
export type ToolCallStatus = 'running' | 'done' | 'error';

/** Вызов инструмента в assistant-записи транскрипта. */
export interface TurnToolCall {
  id: string;
  name: string;
  args: unknown;
}

/**
 * Одна запись транскрипта хода (то, что персистится в сессию и рендерится в чате):
 * assistant-реплика (с возможными tool-вызовами) либо результат инструмента.
 * Зеркалит SessionMessage (assistant|tool) без ts.
 */
export type TurnRecord =
  | { role: 'assistant'; content: string; toolCalls?: TurnToolCall[] }
  | { role: 'tool'; name: string; toolCallId: string; result: unknown };

/** События одного хода (main → renderer), один канал `agent:event`. */
export type AgentEvent =
  | { type: 'status'; phase: TurnPhase; turnId: number; reacting?: boolean }
  // Статусы no-provider и llm-disabled зависят от LLM. Для микрофона
  // и озвучки клиент отдельно проверяет STT и TTS.
  | { type: 'providers'; llm: ModuleAvailability; stt: ModuleAvailability; tts: ModuleAvailability }
  | { type: 'transcript'; text: string }
  // persisted: реплика УЖЕ записана в сессию main'ом (watcher-ход) — показать, но не писать.
  | {
      type: 'userMessage';
      text: string;
      via: MessageVia;
      source?: string;
      persisted?: boolean;
      interaction?: AvatarInteraction;
    }
  | { type: 'assistantTurn'; records: TurnRecord[]; persisted?: boolean }
  | { type: 'compacted'; summary: string; replaces: number; model: string }
  | { type: 'textDelta'; piece: string }
  // Черновик стрима устарел: блокирующий фолбэк генерирует ответ заново.
  | { type: 'textReset' }
  | { type: 'toolCall'; id: string; name: string; label: string; status: ToolCallStatus }
  | { type: 'audioChunk'; chunk: AgentAudioChunk }
  | { type: 'speechEnd'; turnId: number }
  | { type: 'speechCancel'; turnId: number }
  | { type: 'sessionReset' }
  // Усыновление сессии: main завёл/держит сессию (watcher-переписка) — renderer принимает
  // её как currentSessionId. null игнорируется.
  | { type: 'sessionId'; id: string | null }
  // Mute изменился на стороне main (авто-снятие при появлении
  // активного TTS) — renderer обновляет поверхности без эха-персиста.
  | { type: 'muted'; muted: boolean }
  // Ошибка пайплайна: module — стадия каскада STT→LLM→TTS, kind — «не
  // настроен» / «выключен свитчером» / сетевая-провайдерская, message —
  // тело ошибки (без трейса). Renderer показывает глобальную модалку (PipelineErrorModal).
  | {
      type: 'error';
      module: 'stt' | 'llm' | 'tts';
      kind: 'not-configured' | 'disabled' | 'provider';
      message: string;
    };

/** Метаданные ожидающего вложения чат-реплики — чип в инпуте.
 *  Путь файла живёт только в main; наружу — opaque-id + имя/размер. */
export interface ChatAttachmentMeta {
  id: string;
  name: string;
  size: number;
}

export const agentApi = {
  // Подписаться на события хода + получить снапшот текущего состояния.
  attach: () => ipcRenderer.invoke('agent:attach') as Promise<void>,

  // --- команды ---
  // attachmentIds — id вложений из pickAttachments, прикреплённых к реплике.
  sendText: (text: string, attachmentIds?: string[]) =>
    ipcRenderer.invoke('agent:sendText', text, attachmentIds) as Promise<void>,
  // Выбор файлов-вложений: системный диалог открывает MAIN (поверх
  // вызывающего окна); отмена → пустой массив.
  pickAttachments: () =>
    ipcRenderer.invoke('agent:pickAttachments') as Promise<ChatAttachmentMeta[]>,
  // Крестик на чипе — убрать невыбранное вложение из стэша main.
  discardAttachment: (id: string) =>
    ipcRenderer.invoke('agent:discardAttachment', id) as Promise<void>,
  utterance: (wavBytes: Uint8Array, meta?: UtteranceMeta) =>
    ipcRenderer.invoke('agent:utterance', wavBytes, meta) as Promise<void>,
  setMuted: (muted: boolean) => ipcRenderer.invoke('agent:setMuted', muted) as Promise<void>,
  setSuspended: (suspended: boolean) =>
    ipcRenderer.invoke('agent:setSuspended', suspended) as Promise<void>,
  loadSession: (id: string) => ipcRenderer.invoke('agent:loadSession', id) as Promise<void>,
  // Синк currentSessionId в main (владелец id — renderer; зеркало нужно main'у для персиста
  // watcher-ходов). null = активной сессии нет.
  setSessionId: (id: string | null) =>
    ipcRenderer.invoke('agent:setSessionId', id) as Promise<void>,
  reset: () => ipcRenderer.invoke('agent:reset') as Promise<void>,
  // Компакция контекста: свернуть старый диалог в резюме. Возвращает
  // true, если компакция произошла. Пока ручной триггер (из DevTools-консоли).
  compact: () => ipcRenderer.invoke('agent:compact') as Promise<boolean>,
  refreshContext: () => ipcRenderer.invoke('agent:refreshContext') as Promise<void>,
  refreshProviders: () => ipcRenderer.invoke('agent:refreshProviders') as Promise<void>,

  // Спекулятивный ранний STT: выстрел на паузе внутри сегмента и
  // отмена при возобновлении речи. Оба — send (fire-and-forget); финальная реплика
  // связывается с выстрелом через meta.prefetchId в utterance().
  sttPrefetch: (id: string, wavBytes: Uint8Array) =>
    ipcRenderer.send('agent:sttPrefetch', id, wavBytes),
  sttPrefetchCancel: (id: string) => ipcRenderer.send('agent:sttPrefetchCancel', id),

  // Прогрев соединений к активным провайдерам: дёргается на
  // начале захвата речи — к моменту запросов пайплайна TLS уже установлен.
  warmup: () => ipcRenderer.send('agent:warmup'),
  reportInput: (
    kind: 'voice' | 'home' | 'chat' | 'draft' | 'chatDraft' | 'session',
    active: boolean,
  ) => ipcRenderer.send('agent:input', kind, active),

  // Отмена текущего хода (Stop / barge-in). send — мгновенно, без ответа.
  cancel: () => ipcRenderer.send('agent:cancel'),

  // Подтверждение опустошения очереди воспроизведения хода (renderer → main).
  playbackDone: (turnId: number) => ipcRenderer.send('agent:playbackDone', turnId),

  // Отправляем звук только при наличии подписчика. Компаньону передаём часы.
  speechAudio: (msg: SpeechMessage) => ipcRenderer.send('agent:speechAudio', msg),
  onSpeechPosition: (cb: (position: SpeechPosition | null) => void) => {
    const listener = (_event: unknown, position: SpeechPosition | null): void => cb(position);
    ipcRenderer.on('agent:speechPosition', listener);
    return () => ipcRenderer.removeListener('agent:speechPosition', listener);
  },

  // --- подписка на события ---
  onEvent: (cb: (event: AgentEvent) => void) => {
    const listener = (_e: unknown, event: AgentEvent): void => cb(event);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
};

export type AgentApi = typeof agentApi;
