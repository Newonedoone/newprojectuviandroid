import { create } from 'zustand';
import {
  AgentClient,
  type AssistantStatus,
  type BargeInSensitivity,
  type ModulesAvailability,
  type PipelineError,
  type ToolCallInfo,
} from '@renderer/lib/cognitive/agent-client';
import type { MicState } from '@renderer/lib/cognitive/voice-input';
import type { VoiceMode } from '@renderer/lib/cognitive/config';

// Тип политики approval выводим из API настроек (единый источник — preload), чтобы
// не дублировать литерал и не разъезжаться.
type AgentApprovalPolicy = Awaited<
  ReturnType<typeof window.electronSettings.getAgentApproval>
>['policy'];

// Тонкий Zustand-адаптер над AgentClient — renderer-side I/O-клиентом мозга,
// который живёт в main. Колбэки клиента пишут состояние в
// стор, экшены стора зовут его методы/команды. Инстанс один на приложение и живёт
// за пределами React — переживает навигацию (микрофон/воспроизведение не рвутся).
//
// Слой сессий (useSessionStore) подключается к этому же инстансу через
// getAgentClient() (sink + loadSession/reset), поэтому инстанс вынесен на уровень
// модуля и доступен аксессором — без импорта useSessionStore здесь (во избежание
// цикла: сессии зависят от ассистента, не наоборот).

// Ход «в полёте» (от STT до конца ответа): на это время блокируем переключение/
// старт сессий, чтобы ход оставался атомарным и привязанным к своей сессии.
// Жизненный цикл хода держит main; renderer выводит busy из фазы статуса.
const BUSY_STATUSES: AssistantStatus[] = ['transcribing', 'thinking', 'speaking'];
function isBusyStatus(status: AssistantStatus): boolean {
  return BUSY_STATUSES.includes(status);
}

interface AssistantState {
  status: AssistantStatus;
  /**
   * Доступность модулей пайплайна (тристейт) — для перехватчиков на
   * кнопках микрофона/Mute (gateModule) и прочих статусных поверхностей.
   */
  modules: ModulesAvailability;
  /** Ход агента в полёте (STT/LLM/TTS) — на это время сессии не переключаются. */
  busy: boolean;
  reacting: boolean;
  /**
   * Агент на паузе: Home в режиме редактирования положения модели. Как и `busy`, держит
   * недоступным переключатель профилей — main в этом состоянии его отклонит.
   */
  suspended: boolean;
  micState: MicState;
  micMode: VoiceMode;
  /**
   * Озвучка ответов выключена (глобальный Mute): персистится между
   * запусками, поверхности — ChatPage, иконка на Home, пункт меню трея.
   */
  muted: boolean;
  /** Последняя распознанная голосовая реплика (для плейсхолдера чат-инпута). */
  lastTranscript: string | null;
  /**
   * Живой черновик стримящегося ответа: текст текущего хода по мере
   * отдачи LLM (события textDelta), рендерится в ChatPage вместо индикатора
   * ожидания. null — черновика нет (ход не идёт либо путь без дельт — например,
   * блокирующий фолбэк). Финализация хода (assistantTurn) его замещает.
   */
  streamingText: string | null;
  /** Вызовы инструментов текущего хода (чипы tool-call); чистятся к концу хода. */
  toolCalls: ToolCallInfo[];
  /**
   * Ошибка пайплайна STT/LLM/TTS — глобальная модалка PipelineErrorModal
   * в AppLayout. Одно значение (не очередь): main шлёт максимум одну ошибку на ход,
   * более свежая заменяет предыдущую. null — модалка скрыта.
   */
  pipelineError: PipelineError | null;
  /** Текущий уровень автономии approval-гейта (Settings UI). */
  approvalPolicy: AgentApprovalPolicy;
  /** Инструменты «всегда разрешать» (таблица в настройках; имена как есть). */
  approvalAllowlist: string[];
  /** Разрешённые папки встроенных файловых инструментов в активном профиле. */
  fsRoots: string[];
  /** Barge-in в ALWAYS включён (настройка SettingsPage; по умолчанию off). */
  bargeInEnabled: boolean;
  /** Строгость barge-in в ALWAYS (low/medium/high). */
  bargeInSensitivity: BargeInSensitivity;
  /** Отправить реплику; attachmentIds — вложения из agent:pickAttachments. */
  sendText: (text: string, attachmentIds?: string[]) => void;
  /**
   * Очистить живой черновик стрима. Штатно зовётся из useSessionStore при
   * финализации хода (onAssistantTurn — финальный транскрипт замещает черновик)
   * и на сбросах/усыновлении сессии как бэкстоп.
   */
  clearStreamingText: () => void;
  /** Прервать текущий ход агента (Stop / barge-in): обрыв LLM-стрима + TTS. */
  cancel: () => void;
  /** Закрыть модалку ошибки пайплайна (кнопки Close / Open Modules). */
  dismissPipelineError: () => void;
  /**
   * Перехватчик недоступного модуля: если модуль не 'active' —
   * показывает модалку PipelineErrorModal («не настроен» с Open Modules либо
   * «выключен» с Turn on) и возвращает true (действие кнопки НЕ выполнять).
   * Вешается на кнопку микрофона (stt, только путь ВКЛЮЧЕНИЯ), тоглы Mute (tts,
   * только путь СНЯТИЯ mute — замьютиться можно всегда) и бадж TURNED OFF (llm).
   */
  gateModule: (module: 'stt' | 'llm' | 'tts') => boolean;
  /** Сменить уровень автономии approval-гейта (персист в main). */
  setApprovalPolicy: (policy: AgentApprovalPolicy) => void;
  /**
   * Перечитать политику + allowlist из main. Нужно на заходе в Settings: «Allow
   * always» жмётся в отдельном окне approval и пишет allowlist в main напрямую,
   * поэтому состояние Home надо синхронизировать при показе таблицы.
   */
  refreshApprovalSettings: () => void;
  /** Убрать один инструмент из allowlist (крестик в таблице). */
  removeApprovalTool: (name: string) => void;
  /** Очистить allowlist целиком (кнопка Clear). */
  clearApprovalAllowlist: () => void;
  /** Перечитать белый список ФС-корней из main (на заходе в Settings). */
  refreshFsRoots: () => void;
  /** Добавить ФС-корень (путь из picker или ручного ввода); ошибку валидации возвращаем для UI. */
  addFsRoot: (path: string) => Promise<{ ok: boolean; error?: string }>;
  /** Убрать ФС-корень из белого списка (крестик в таблице). */
  removeFsRoot: (path: string) => void;
  /** Нативный выбор папки (только директория); путь или null при отмене. */
  pickFsDirectory: () => Promise<string | null>;
  toggleMic: () => void;
  toggleMicMode: () => void;
  pttPress: () => void;
  pttRelease: () => void;
  /** One-shot голосовой захват по глобальному хоткею компаньона. */
  captureOnce: () => void;
  setTyping: (typing: boolean) => void;
  /** Пауза агента на время редактирования положения модели (Home). */
  setSuspended: (suspended: boolean) => void;
  /** Включить/выключить озвучку ответов (TTS). */
  setMuted: (muted: boolean) => void;
  /** Включить/выключить barge-in в ALWAYS (SettingsPage). */
  setBargeInEnabled: (enabled: boolean) => void;
  /** Сменить строгость barge-in в ALWAYS (SettingsPage). */
  setBargeInSensitivity: (sensitivity: BargeInSensitivity) => void;
  /**
   * Сообщить клиенту актуальный тогл wake word: персист и форма — на
   * VoicePage через electronSettings, клиенту флаг нужен только чтобы глушить
   * микрореакцию «слушаю» в ALWAYS (фоновая речь не должна наклонять голову).
   */
  notifyWakeWordEnabled: (enabled: boolean) => void;
  /**
   * Перечитать контекстные документы агента (AGENTS.md / USER.md) и пересобрать
   * системный промпт. main читает файлы напрямую. Зовётся после сохранения на
   * Character-страницах, чтобы правки применялись без перезапуска.
   */
  refreshContext: () => Promise<void>;
  /**
   * Перечитать готовность активных провайдеров всех трёх модулей (раздел Modules)
   * и обновить статус. Зовётся после правок провайдеров (useModulesStore), чтобы
   * индикатор no-provider/standby менялся без перезапуска.
   */
  refreshProviders: () => Promise<void>;
}

// Единственный инстанс AgentClient на уровне модуля — чтобы getAgentClient() мог
// отдать его слою сессий, а колбэки замыкали set() стора.
let agentInstance: AgentClient | null = null;

export const useAssistantStore = create<AssistantState>((set) => {
  // Объединяем фрагменты ответа по таймеру. Иначе при каждом обновлении
  // текста чату приходится заново разбирать весь Markdown черновика.
  const STREAM_FLUSH_MS = 80;
  let streamBuffer = '';
  let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
  const clearStreamingDraft = (): void => {
    streamBuffer = '';
    if (streamFlushTimer !== null) {
      clearTimeout(streamFlushTimer);
      streamFlushTimer = null;
    }
    set({ streamingText: null });
  };

  const agent = new AgentClient({
    // Ход закончился (фаза вышла из busy) — гасим чипы tool-call прошлого хода и
    // черновик стрима (бэкстоп: штатно черновик чистит onAssistantTurn в useSessionStore).
    onStatusChange: (status, reacting) => {
      const busy = isBusyStatus(status);
      if (!busy) clearStreamingDraft();
      set((s) => ({
        status,
        busy,
        reacting,
        toolCalls: busy ? s.toolCalls : [],
      }));
    },
    onModulesChange: (modules) => set({ modules }),
    onMicStateChange: (micState) => set({ micState }),
    onMicModeChange: (micMode) => set({ micMode }),
    onTranscript: (lastTranscript) => set({ lastTranscript }),
    // Дельта стрима — в буфер; флаш в стор не чаще STREAM_FLUSH_MS (см. выше).
    onTextDelta: (piece) => {
      streamBuffer += piece;
      if (streamFlushTimer === null) {
        streamFlushTimer = setTimeout(() => {
          streamFlushTimer = null;
          set({ streamingText: streamBuffer });
        }, STREAM_FLUSH_MS);
      }
    },
    // Блокирующий фолбэк генерирует ответ заново — черновик первой попытки устарел.
    onTextReset: clearStreamingDraft,
    onBargeInChange: (bargeInEnabled, bargeInSensitivity) =>
      set({ bargeInEnabled, bargeInSensitivity }),
    // Mute изменился вне экшена стора (восстановление из настроек на старте,
    // переключение из трея) — синхронизируем все UI-поверхности.
    onMutedChange: (muted) => set({ muted }),
    // Upsert чипа по id: tool-call (running) → tool-result (done/error) обновляет тот же.
    onToolCall: (info) =>
      set((s) => {
        const idx = s.toolCalls.findIndex((c) => c.id === info.id);
        if (idx === -1) return { toolCalls: [...s.toolCalls, info] };
        const next = s.toolCalls.slice();
        next[idx] = info;
        return { toolCalls: next };
      }),
    // Ошибка пайплайна → глобальная модалка; свежая заменяет предыдущую.
    onPipelineError: (pipelineError) => set({ pipelineError }),
  });
  agentInstance = agent;

  // Загрузить уровень автономии + allowlist из main (на старте).
  void window.electronSettings
    .getAgentApproval()
    .then((s) => set({ approvalPolicy: s.policy, approvalAllowlist: s.allowlist }))
    .catch((e) => console.error('[useAssistantStore] getAgentApproval failed:', e));

  return {
    status: 'standby',
    modules: { llm: 'not-configured', stt: 'not-configured', tts: 'not-configured' },
    busy: false,
    reacting: false,
    suspended: false,
    micState: agent.micState,
    micMode: agent.micMode,
    muted: false,
    lastTranscript: null,
    streamingText: null,
    toolCalls: [],
    pipelineError: null,
    approvalPolicy: 'balanced',
    approvalAllowlist: [],
    fsRoots: [],
    bargeInEnabled: false,
    bargeInSensitivity: 'medium',
    refreshContext: () => agent.refreshContext(),
    refreshProviders: () => agent.refreshProviders(),
    sendText: (text, attachmentIds) => void agent.sendText(text, attachmentIds),
    clearStreamingText: clearStreamingDraft,
    cancel: () => agent.cancel(),
    dismissPipelineError: () => set({ pipelineError: null }),
    gateModule: (module) => {
      const availability = useAssistantStore.getState().modules[module];
      if (availability === 'active') return false;
      // Переиспользуем PipelineErrorModal: те же тексты и
      // кнопки, что у per-use ошибок; message пуст — эти ветки модалки
      // его не показывают.
      set({
        pipelineError: {
          module,
          kind: availability === 'disabled' ? 'disabled' : 'not-configured',
          message: '',
        },
      });
      return true;
    },
    setApprovalPolicy: (policy) => {
      set({ approvalPolicy: policy }); // оптимистично — мгновенный отклик UI
      void window.electronSettings
        .setAgentApprovalPolicy(policy)
        .then((s) => set({ approvalPolicy: s.policy, approvalAllowlist: s.allowlist }))
        .catch((e) => console.error('[useAssistantStore] setAgentApprovalPolicy failed:', e));
    },
    refreshApprovalSettings: () => {
      void window.electronSettings
        .getAgentApproval()
        .then((s) => set({ approvalPolicy: s.policy, approvalAllowlist: s.allowlist }))
        .catch((e) => console.error('[useAssistantStore] refreshApprovalSettings failed:', e));
    },
    removeApprovalTool: (name) => {
      void window.electronSettings
        .removeAgentAllowlistTool(name)
        .then((s) => set({ approvalAllowlist: s.allowlist }))
        .catch((e) => console.error('[useAssistantStore] removeAgentAllowlistTool failed:', e));
    },
    refreshFsRoots: () => {
      void window.electronSettings
        .getAgentFsRoots()
        .then((roots) => set({ fsRoots: roots }))
        .catch((e) => console.error('[useAssistantStore] getAgentFsRoots failed:', e));
    },
    addFsRoot: async (path) => {
      try {
        const res = await window.electronSettings.addAgentFsRoot(path);
        if (res.ok) {
          set({ fsRoots: res.roots });
          return { ok: true };
        }
        return { ok: false, error: res.error };
      } catch (e) {
        console.error('[useAssistantStore] addAgentFsRoot failed:', e);
        return { ok: false, error: 'Could not add the folder.' };
      }
    },
    removeFsRoot: (path) => {
      void window.electronSettings
        .removeAgentFsRoot(path)
        .then((roots) => set({ fsRoots: roots }))
        .catch((e) => console.error('[useAssistantStore] removeAgentFsRoot failed:', e));
    },
    pickFsDirectory: () => window.electronSettings.pickDirectory(),
    clearApprovalAllowlist: () => {
      void window.electronSettings
        .clearAgentAllowlist()
        .then((s) => set({ approvalAllowlist: s.allowlist }))
        .catch((e) => console.error('[useAssistantStore] clearAgentAllowlist failed:', e));
    },
    toggleMic: () => void agent.toggleMic(),
    toggleMicMode: () => void agent.toggleMicMode(),
    pttPress: () => void agent.pttPress(),
    pttRelease: () => void agent.pttRelease(),
    captureOnce: () => void agent.captureOnce(),
    setTyping: (typing) => agent.setTyping(typing),
    setSuspended: (suspended) => {
      set({ suspended });
      void agent.setSuspended(suspended);
    },
    setMuted: (muted) => {
      agent.setMuted(muted);
      set({ muted });
    },
    // barge-in: AgentClient персистит и применяет, состояние стора синхронит
    // onBargeInChange — но обновим оптимистично, чтобы UI реагировал мгновенно.
    setBargeInEnabled: (enabled) => {
      agent.setBargeInEnabled(enabled);
      set({ bargeInEnabled: enabled });
    },
    setBargeInSensitivity: (sensitivity) => {
      agent.setBargeInSensitivity(sensitivity);
      set({ bargeInSensitivity: sensitivity });
    },
    notifyWakeWordEnabled: (enabled) => agent.setWakeWordEnabled(enabled),
  };
});

/**
 * Аксессор единственного инстанса AgentClient для слоя сессий (useSessionStore):
 * подключение sink'а и loadSession/resetConversation. Форсирует инициализацию
 * стора, если она ещё не случилась.
 */
export function getAgentClient(): AgentClient {
  if (!agentInstance) useAssistantStore.getState();
  return agentInstance as AgentClient;
}

// Один критерий для автоматических клипов и возврата ног в исходную стойку.
export function isConversationBusy(): boolean {
  const { busy, micState } = useAssistantStore.getState();
  return busy || micState === 'listening';
}
