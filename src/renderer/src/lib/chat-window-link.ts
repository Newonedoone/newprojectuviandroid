// ============================================
// CHAT WINDOW LINK — зеркало состояния чата Home → отдельное окно чата
// ============================================
// Отдельное окно чата — репрезентация ChatPage в своём
// renderer-процессе: живых сторов там нет (AgentClient инертен). Владелец сессий
// и единственный живой AgentClient — окно Home; этот модуль (только в нём):
//  - по подпискам zustand гонит в main ПАТЧИ состояния чата (изменившиеся поля
//    кадра; main мержит их в кэш и ретранслирует окну — паттерн companion-link,
//    но патчами: полный кадр таскает весь лог сессии, гонять его на каждую
//    дельту стрима было бы дорого);
//  - исполняет команды окна (sendText/cancel/setMuted/newSession) ШТАТНЫМИ
//    экшенами сторов — те же гарды (busy) и side-effects, что у ChatPage/Home;
//    session routing не дублируется.
// Насос живёт, только пока окно чата открыто (события chatWindow:openChanged от
// main; при перезагрузке renderer'а Home — догон через chatWindow:isOpen).

import { setChatWindowTyping } from './audio-bus';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useSessionStore } from '@renderer/store/useSessionStore';

// Типы выводим из API на window (единый источник — src/preload/api/chat-window.ts).
type ChatWindowFrame = NonNullable<Awaited<ReturnType<typeof window.electronChatWindow.getState>>>;
type ChatWindowPatch = Parameters<typeof window.electronChatWindow.pushState>[0];
type ChatWindowCommand = Parameters<typeof window.electronChatWindow.sendCommand>[0];

// Поля кадра для пооконного диффа. Сравнение по ссылке/значению корректно:
// массивы (entries/toolCalls) сторы заменяют иммутабельно.
const FRAME_KEYS = [
  'sessionId',
  'entries',
  'sessions',
  'awaitingReply',
  'busy',
  'reacting',
  'muted',
  'streamingText',
  'toolCalls',
  'tts',
] as const satisfies readonly (keyof ChatWindowFrame)[];

let pumpUnsubscribers: Array<() => void> = [];
// Последний отправленный кадр — сторы дёргаются чаще, чем меняется видимое
// (useAssistantStore эмитит и статусы/микрофон); шлём только реальные изменения.
let lastSentFrame: ChatWindowFrame | null = null;
let initialized = false;

// Снимок текущего состояния чата — то же, что видел бы ChatPage из живых сторов.
function computeFrame(): ChatWindowFrame {
  const { currentSessionId, currentEntries, awaitingReply, sessions } = useSessionStore.getState();
  const { busy, reacting, muted, streamingText, toolCalls, modules } = useAssistantStore.getState();
  return {
    sessionId: currentSessionId,
    entries: currentEntries,
    sessions,
    awaitingReply,
    busy,
    reacting,
    muted,
    streamingText,
    toolCalls,
    tts: modules.tts,
  };
}

function pushFrame(): void {
  const frame = computeFrame();
  const prev = lastSentFrame;
  const patch: Record<string, unknown> = {};
  let changed = false;
  for (const key of FRAME_KEYS) {
    if (!prev || frame[key] !== prev[key]) {
      patch[key] = frame[key];
      changed = true;
    }
  }
  if (!changed) return;
  lastSentFrame = frame;
  window.electronChatWindow.pushState(patch as ChatWindowPatch);
}

// Насос кадров (idempotent): первый пуш — полный кадр (lastSentFrame сброшен),
// окно чата догонит его через chatWindow:getState из кэша main.
function startPump(): void {
  if (pumpUnsubscribers.length > 0) return;
  lastSentFrame = null;
  pushFrame();
  pumpUnsubscribers = [
    useSessionStore.subscribe(pushFrame),
    useAssistantStore.subscribe(pushFrame),
  ];
}

function stopPump(): void {
  setChatWindowTyping(false);
  window.electronAgent.reportInput('chat', false);
  window.electronAgent.reportInput('chatDraft', false);
  pumpUnsubscribers.forEach((unsub) => unsub());
  pumpUnsubscribers = [];
  lastSentFrame = null;
}

// Команды окна чата — штатными экшенами сторов. Гарды внутри них (busy при
// newSession и т.п.) работают как для ChatPage; UI окна кнопки и так дизейблит
// по зеркалируемому busy — экшены здесь backstop от гонок.
function handleCommand(command: ChatWindowCommand): void {
  switch (command.type) {
    case 'typing':
      setChatWindowTyping(command.active);
      window.electronAgent.reportInput('chat', command.active);
      break;
    case 'draft':
      window.electronAgent.reportInput('chatDraft', command.active);
      break;
    case 'sendText':
      // attachments — id вложений из стэша main; тот же sendText, что
      // у ChatPage/ControlBar, резолвит их на стороне main.
      useAssistantStore.getState().sendText(command.text, command.attachments);
      break;
    case 'cancel':
      useAssistantStore.getState().cancel();
      break;
    case 'setMuted':
      useAssistantStore.getState().setMuted(command.muted);
      break;
    case 'newSession':
      useSessionStore.getState().newSession();
      break;
    // Переключение сессии из Drawer истории: тот же openSession, что у карточек
    // HistoryListPage/ChatPage (busy-гард и «уже активная — no-op» внутри).
    case 'openSession':
      void useSessionStore.getState().openSession(command.id);
      break;
  }
}

/**
 * Подключить Home-сторону зеркала (зовётся один раз из AppLayout; guard — на
 * StrictMode-двойной mount). Подписки живут весь срок окна Home.
 */
export function initChatWindowHost(): void {
  if (initialized) return;
  initialized = true;
  window.electronChatWindow.onCommand(handleCommand);
  window.electronChatWindow.onOpenChanged((open) => (open ? startPump() : stopPump()));
  // Перезагрузка renderer'а Home при уже открытом окне чата (dev/HMR): событие
  // openChanged прозвучало до наших подписок — спрашиваем текущее состояние сами.
  void window.electronChatWindow
    .isOpen()
    .then((open) => {
      if (open) startPump();
    })
    .catch((e) => console.error('[chat-window-link] isOpen failed:', e));
}

/** Открыть окно чата (или сфокусировать уже открытое) — кнопка в хэдере. */
export function openChatWindow(): void {
  void window.electronChatWindow
    .open()
    .catch((e) => console.error('[chat-window-link] open failed:', e));
}
