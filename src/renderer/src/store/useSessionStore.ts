import { create } from 'zustand';
import { getAgentClient, useAssistantStore } from './useAssistantStore';
import { useSubtitlesStore } from './useSubtitlesStore';

// Слой сессий: владеет currentSessionId (сквозная активная сессия), списком
// истории и сообщениями открытой сессии. Подключается к единственному AgentClient
// через getAgentClient(): принимает события диалога (onUserMessage/onAssistantTurn)
// и персистит их в main (sessions/ профиля), а при открытии/переключении —
// просит main гидрировать контекст историей (loadSession). Сам мозг живёт в main.
//
// currentSessionId хранится ТОЛЬКО здесь (Zustand), не в electron-store: при
// перезапуске приложения сбрасывается. Сессия создаётся лениво — при первой
// реплике в любом режиме (Home/компаньон/чат), либо явной кнопкой New session.
// Перезаписывается только явно: новой сессией, переключением или удалением.

// Типы выводим из API на window (единый источник — src/preload/api/session.ts),
// чтобы не дублировать и не разъезжаться.
export type SessionMeta = Awaited<ReturnType<typeof window.electronSession.list>>[number];
type ReadResult = NonNullable<Awaited<ReturnType<typeof window.electronSession.read>>>;
/** Одна запись лога открытой сессии: сообщение либо чекпойнт-резюме. */
export type SessionEntry = ReadResult['entries'][number];
/** Сообщение (есть role) — отличаем от чекпойнта при оптимистичных дозаписях/рендере. */
export type SessionMessageEntry = Extract<SessionEntry, { role: string }>;
/** Чекпойнт-резюме (type:'summary') — рендерится разделителем «… summarized». */
export type SessionSummaryEntry = Extract<SessionEntry, { type: 'summary' }>;

/** Запись-резюме ли это (а не сообщение) — гард для рендера разделителя в ChatPage. */
export function isSummaryEntry(e: SessionEntry): e is SessionSummaryEntry {
  return 'type' in e && (e as { type?: string }).type === 'summary';
}

// id сессии. crypto.randomUUID требует secure context; file:// в Electron им
// считается, но на всякий случай — безопасный фолбэк (без крипто-стойкости она
// тут и не нужна, важна лишь уникальность имени файла).
function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Синк currentSessionId в main: владелец id — этот стор, main держит зеркало для
// персиста watcher-ходов (они пишутся в файлы из main и работают без окна). Зовём при каждом
// изменении id, КРОМЕ путей, где main узнаёт сам: openSession → loadSession (main ставит зеркало),
// reset (main нулит), усыновление (id пришёл ОТ main).
function syncSessionId(id: string | null): void {
  void window.electronAgent
    .setSessionId(id)
    .catch((e) => console.error('[useSessionStore] setSessionId sync failed:', e));
}

// Единая последовательная очередь дозаписи в файлы сессий. Гарантирует порядок
// записей в .jsonl, когда колбэки sink срабатывают встык — транскрипт хода
// (onAssistantTurn) и сводка (onCompacted) в конце того же хода. Сводка
// должна следовать за сообщениями, поскольку она заменяет весь контекст выше.
// Дозаписи мелкие/редкие, поэтому глобальная сериализация дешевле racy per-handler
// логики. Ошибка одной задачи не рвёт очередь (логируется, цепочка продолжается).
let appendTail: Promise<unknown> = Promise.resolve();
function enqueueAppend(task: () => Promise<unknown>): void {
  const run = (): Promise<unknown> =>
    task().catch((e) => console.error('[useSessionStore] session append failed:', e));
  appendTail = appendTail.then(run, run);
}

/**
 * Дождаться, пока очередь дозаписи опустеет (смена профиля): main после
 * переключения пишет сессии в папку нового профиля, а запись хода прежнего профиля,
 * отставшая на миг, иначе легла бы туда.
 */
export function flushSessionWrites(): Promise<void> {
  return appendTail.then(() => undefined);
}

interface SessionState {
  /** Активная сквозная сессия (null — ещё не начинали диалог после запуска). */
  currentSessionId: string | null;
  /** Список истории (саммари сессий), свежие сверху. */
  sessions: SessionMeta[];
  /** Записи открытой сессии — сообщения + чекпойнты-резюме (для ChatPage; live). */
  currentEntries: SessionEntry[];
  /** Ждём ответ агента (индикатор «печатает/отвечает» в ChatPage). */
  awaitingReply: boolean;
  /** Идёт загрузка сессии из файла. */
  loadingSession: boolean;

  /** Перечитать список сессий из main. */
  refreshList: () => Promise<void>;
  /**
   * Начать новую пустую сессию (файлы создадутся при первой реплике). Возвращает
   * id новой сессии или null, если ход агента ещё идёт (старт запрещён).
   */
  newSession: () => string | null;
  /** Открыть сессию: гидрировать контекст System 2 и показать историю. */
  openSession: (id: string) => Promise<void>;
  renameSession: (id: string, title: string) => Promise<void>;
  /** Удалить сессию (если активна — сбрасываем currentSessionId). */
  deleteSession: (id: string) => Promise<void>;
}

export const useSessionStore = create<SessionState>((set, get) => {
  // session:append возвращает обновлённые метаданные. Поднимаем сессию
  // вверх по updatedAt без повторного чтения всего списка.
  const upsertMeta = (meta: SessionMeta): void => {
    set((s) => ({ sessions: [meta, ...s.sessions.filter((m) => m.id !== meta.id)] }));
  };

  // Подключаем приёмник событий диалога к единственному AgentClient. Мозг (main)
  // не знает про файлы/currentSessionId — лишь сообщает о репликах, persist здесь.
  getAgentClient().setSessionSink({
    onUserMessage: ({ text, via, source, persisted, interaction }) => {
      // Ленивое создание сессии при первой реплике после запуска/сброса. persisted-ход (watcher)
      // сюда с пустым id не приходит: main шлёт sessionId-событие ДО userMessage — усыновление
      // уже выставило currentSessionId; ветка ниже — для локальных ходов.
      let id = get().currentSessionId;
      if (!id) {
        id = makeSessionId();
        set({ currentSessionId: id });
        syncSessionId(id);
      }
      // source — метка внешнего канала (watcher, напр. 'Telegram'): бейдж в History.
      const optimistic: SessionMessageEntry = {
        role: 'user',
        content: text,
        ts: new Date().toISOString(),
        via,
        ...(interaction ? { interaction } : {}),
        ...(source ? { source } : {}),
      };
      set((s) => ({ currentEntries: [...s.currentEntries, optimistic], awaitingReply: true }));
      // persisted: main уже записал реплику в файл (watcher-ход) — не дублируем, только
      // обновляем список истории (meta уже на диске к моменту события).
      if (persisted) {
        void get().refreshList();
        return;
      }
      enqueueAppend(() =>
        window.electronSession
          .append(id, {
            role: 'user',
            content: text,
            via,
            ...(source ? { source } : {}),
            ...(interaction ? { interaction } : {}),
          })
          .then((meta) => upsertMeta(meta)),
      );
    },

    // Усыновление сессии: main завёл сессию watcher-ходом (или отдал своё зеркало в
    // снапшоте attach — напр., переписка шла при закрытом окне). Принимаем id и гидрируем вид
    // из файла; контекст main уже живёт этой сессией — loadSession НЕ зовём. Гонка чтения с
    // оптимистичными записями терпима: main пишет файл ДО эмита событий, а ход занимает секунды.
    onSessionAdopted: (id) => {
      if (get().currentSessionId === id) return;
      useAssistantStore.getState().clearStreamingText(); // бэкстоп: черновик чужой сессии не тащим
      useSubtitlesStore.getState().clearReply(); // субтитры прежней сессии тоже не тащим
      set({ currentSessionId: id, currentEntries: [], awaitingReply: false });
      void window.electronSession
        .read(id)
        .then((data) => {
          if (get().currentSessionId !== id) return; // уже переключились — не клоббим
          set({ currentEntries: data?.entries ?? [] });
          return get().refreshList();
        })
        .catch((e) => console.error('[useSessionStore] adopt hydrate failed:', e));
    },

    // Сброс сессии по команде /new из мессенджер-канала: main уже очистил свой контекст
    // (Orchestrator.reset), здесь лишь нулим currentSessionId + чистим вид — следующее сообщение
    // (Telegram/десктоп) лениво создаст свежую сессию тем же путём, что и всегда (onUserMessage).
    onSessionReset: () => {
      useAssistantStore.getState().clearStreamingText(); // бэкстоп
      useSubtitlesStore.getState().clearReply();
      set({ currentSessionId: null, currentEntries: [], awaitingReply: false });
    },

    // Транскрипт хода: assistant-реплики + tool-результаты (агентский цикл). Пишем
    // все записи по порядку (последовательной цепочкой — чтобы порядок в файле
    // сохранился), оптимистично показываем в открытом чате.
    onAssistantTurn: (records, persisted) => {
      // Финальный транскрипт замещает живой черновик стрима. Оба стора
      // обновляются в одном тике колбэка — React отрендерит сразу итоговое состояние,
      // без кадра «черновик и финал вместе» или «ни того ни другого».
      useAssistantStore.getState().clearStreamingText();
      // Субтитры: фиксируем текст последней реплики агента —
      // все текстовые куски хода (как в черновике стрима). Ход без текста (только
      // tool) реплику не затирает — прежний ответ остаётся «последним».
      const replyText = records
        .flatMap((r) => (r.role === 'assistant' && r.content.trim() ? [r.content] : []))
        .join('\n\n');
      if (replyText) useSubtitlesStore.getState().showReply(replyText);
      set({ awaitingReply: false });
      if (records.length === 0) return; // ошибка/пустой ход (только tool) — писать нечего
      // Ленивое создание сессии (как в onUserMessage). Тихий ход планировщика
      // (напоминание/задача) НЕ эмитит userMessage, поэтому при простое сессии ещё нет —
      // создаём её здесь, чтобы доставка не терялась (раньше при currentSessionId===null
      // ход молча отбрасывался). При обычном ходе сессия уже создана onUserMessage.
      let id = get().currentSessionId;
      if (!id) {
        id = makeSessionId();
        set({ currentSessionId: id });
        syncSessionId(id);
      }
      const ts = new Date().toISOString();
      const optimistic: SessionMessageEntry[] = records.map((r) =>
        r.role === 'assistant'
          ? {
              role: 'assistant',
              content: r.content,
              ts,
              ...(r.toolCalls ? { toolCalls: r.toolCalls } : {}),
            }
          : {
              role: 'tool',
              content: '',
              ts,
              name: r.name,
              toolCallId: r.toolCallId,
              result: r.result,
            },
      );
      set((s) => ({ currentEntries: [...s.currentEntries, ...optimistic] }));
      // persisted: транскрипт watcher-хода уже записан main'ом — только обновить список.
      if (persisted) {
        void get().refreshList();
        return;
      }
      // Весь ход — одной задачей очереди (записи внутри по порядку), чтобы
      // последующий чекпойнт компакции встал строго после них. Список истории
      // обновляем метой последней дозаписи (в ней уже итоговые updatedAt/count).
      enqueueAppend(() =>
        records
          .reduce<Promise<SessionMeta | null>>(
            (chain, r) =>
              chain.then(() =>
                window.electronSession.append(
                  id,
                  r.role === 'assistant'
                    ? {
                        role: 'assistant',
                        content: r.content,
                        ...(r.toolCalls ? { toolCalls: r.toolCalls } : {}),
                      }
                    : {
                        role: 'tool',
                        content: '',
                        name: r.name,
                        toolCallId: r.toolCallId,
                        result: r.result,
                      },
                ),
              ),
            Promise.resolve(null),
          )
          .then((meta) => {
            if (meta) upsertMeta(meta);
          }),
      );
    },

    // Контекст сжат компакцией: дописать чекпойнт-резюме в .jsonl. В ту
    // же очередь, что и реплики, — гарантирует, что чекпойнт встанет ПОСЛЕ сообщений
    // хода (сворачивает всё, что выше). Оптимистично показываем разделитель свёртки в
    // открытом чате — сами сообщения не трогаем (полный транскрипт виден).
    onCompacted: (summary, meta) => {
      const id = get().currentSessionId;
      if (!id) return;
      const entry: SessionSummaryEntry = {
        type: 'summary',
        summary,
        replaces: meta.replaces,
        model: meta.model,
        ts: new Date().toISOString(),
      };
      set((s) => ({ currentEntries: [...s.currentEntries, entry] }));
      enqueueAppend(() =>
        window.electronSession.appendSummary(id, {
          type: 'summary',
          summary,
          replaces: meta.replaces,
          model: meta.model,
        }),
      );
    },
  });

  // Список истории — сразу на старте (для HistoryListPage).
  void (async () => {
    try {
      set({ sessions: await window.electronSession.list() });
    } catch (e) {
      console.error('[useSessionStore] initial list failed:', e);
    }
  })();

  return {
    currentSessionId: null,
    sessions: [],
    currentEntries: [],
    awaitingReply: false,
    loadingSession: false,

    refreshList: async () => {
      try {
        set({ sessions: await window.electronSession.list() });
      } catch (e) {
        console.error('[useSessionStore] list failed:', e);
      }
    },

    newSession: () => {
      // Пока ход агента не завершён — новую сессию не начинаем (ход атомарен и
      // привязан к своей сессии; иначе ответ ушёл бы не туда). UI кнопку тоже
      // дизейблит, это backstop от программного вызова.
      if (useAssistantStore.getState().busy) return null;
      const id = makeSessionId();
      getAgentClient().resetConversation();
      useSubtitlesStore.getState().clearReply(); // «последняя реплика» осталась в прошлой сессии
      set({ currentSessionId: id, currentEntries: [], awaitingReply: false });
      // reset() в main обнулил зеркало — синкаем новый id следом (IPC-порядок сохраняется).
      syncSessionId(id);
      return id;
    },

    openSession: async (id) => {
      // Уже активная сессия — используем живое состояние стора (файл может
      // на миг отставать из-за асинхронной дозаписи), не перечитываем.
      if (id === get().currentSessionId) return;
      // Переключение запрещено, пока идёт ход агента (тот же инвариант, что и
      // newSession): currentSessionId не должен меняться в полёте.
      if (useAssistantStore.getState().busy) return;
      set({ loadingSession: true });
      window.electronAgent.reportInput('session', true);
      try {
        const data = await window.electronSession.read(id);
        if (useAssistantStore.getState().busy) return;
        const entries = data?.entries ?? [];
        // Контекст гидрирует main (читает файл сам); здесь — только показ истории.
        getAgentClient().loadSession(id);
        useSubtitlesStore.getState().clearReply(); // субтитры прежней сессии
        set({ currentSessionId: id, currentEntries: entries, awaitingReply: false });
      } catch (e) {
        console.error('[useSessionStore] openSession failed:', e);
      } finally {
        set({ loadingSession: false });
        window.electronAgent.reportInput('session', false);
      }
    },

    renameSession: async (id, title) => {
      try {
        await window.electronSession.rename(id, title);
        await get().refreshList();
      } catch (e) {
        console.error('[useSessionStore] rename failed:', e);
      }
    },

    deleteSession: async (id) => {
      try {
        await window.electronSession.delete(id);
        if (get().currentSessionId === id) {
          getAgentClient().resetConversation();
          useSubtitlesStore.getState().clearReply();
          set({ currentSessionId: null, currentEntries: [], awaitingReply: false });
        }
        await get().refreshList();
      } catch (e) {
        console.error('[useSessionStore] delete failed:', e);
      }
    },
  };
});
