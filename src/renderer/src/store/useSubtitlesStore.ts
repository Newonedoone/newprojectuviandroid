import { create } from 'zustand';

// Субтитры поверх аватара: настройки (Settings → Appearance,
// персист в electron-store через домен settings:) + зафиксированная ПОСЛЕДНЯЯ
// реплика агента с таймером автоскрытия. Живой черновик стрима сюда НЕ входит —
// он уже живёт в useAssistantStore.streamingText; итоговый текст оверлея хосты
// собирают сами (стрим приоритетнее реплики, см. HomeSubtitles / companion-link).
//
// Поставщик реплик — сессионный слой: useSessionStore зовёт showReply при
// финализации хода (onAssistantTurn) и clearReply при смене/сбросе сессии.
// Зависимость однонаправленная (сессии → субтитры), обратного импорта нет.

// Тип настроек выводим из API (единый источник — preload), чтобы не дублировать.
type SubtitlesSettings = Awaited<ReturnType<typeof window.electronSettings.getSubtitles>>;

/** Длительность CSS-фейда скрытия (SubtitlesOverlay.module.scss) + небольшой запас. */
const HIDE_FADE_MS = 450;

interface SubtitlesState {
  /** Настройки оверлея; до загрузки из main — значения DEFAULT_SUBTITLES main'а. */
  settings: SubtitlesSettings;
  /** Последняя завершённая реплика агента (markdown); null — не показывается. */
  reply: string | null;
  /** Идёт плавное скрытие: текст ещё в DOM, opacity → 0 (класс hiding оверлея). */
  hiding: boolean;
  /**
   * Обновить настройки: оптимистично сразу (слайдер/пикер и live-превью на Home
   * реактивны), запись в main — с дебаунсом (drag генерит поток значений).
   */
  setSettings: (patch: Partial<SubtitlesSettings>) => void;
  /** Зафиксировать завершённую реплику (сессионный слой, финализация хода). */
  showReply: (text: string) => void;
  /** Убрать реплику мгновенно, без фейда (смена/сброс/удаление сессии). */
  clearReply: () => void;
}

export const useSubtitlesStore = create<SubtitlesState>((set, get) => {
  // Таймеры автоскрытия живут в замыкании: hideTimer ждёт задержку после конца
  // ответа, fadeTimer — конец CSS-фейда (после него текст убирается из DOM).
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelTimers = (): void => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
  };

  // Взвести автоскрытие текущей реплики (если включено). Отдельной функцией —
  // зовётся и из showReply, и при смене настроек с видимой репликой.
  const armAutoHide = (): void => {
    cancelTimers();
    const { settings, reply } = get();
    if (!settings.autoHide || reply === null) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      set({ hiding: true });
      fadeTimer = setTimeout(() => {
        fadeTimer = null;
        set({ reply: null, hiding: false });
      }, HIDE_FADE_MS);
    }, settings.hideDelaySec * 1000);
  };

  // Дебаунс записи настроек в main: патчи копятся и уходят одним setSubtitles,
  // когда пользователь перестал крутить контрол (drag слайдера/пикера — поток
  // значений, а electron-store пишет config.json синхронно на каждый set).
  const PERSIST_DEBOUNCE_MS = 250;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPatch: Partial<SubtitlesSettings> = {};

  const schedulePersist = (patch: Partial<SubtitlesSettings>): void => {
    pendingPatch = { ...pendingPatch, ...patch };
    if (persistTimer !== null) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      const toSend = pendingPatch;
      pendingPatch = {};
      void window.electronSettings
        .setSubtitles(toSend)
        .then((settings) => {
          // Ответ main принимаем, только если пользователь не успел накрутить
          // новое (иначе он на миг откатил бы более свежие оптимистичные значения).
          if (persistTimer === null && Object.keys(pendingPatch).length === 0) set({ settings });
        })
        .catch((e) => console.error('[useSubtitlesStore] setSubtitles failed:', e));
    }, PERSIST_DEBOUNCE_MS);
  };

  // Настройки — из main на старте (до ответа — дефолты, совпадающие с main).
  void window.electronSettings
    .getSubtitles()
    .then((settings) => set({ settings }))
    .catch((e) => console.error('[useSubtitlesStore] getSubtitles failed:', e));

  return {
    settings: { enabled: false, fontSize: 18, color: '#ffffff', autoHide: true, hideDelaySec: 10 },
    reply: null,
    hiding: false,

    setSettings: (patch) => {
      // Оптимистично — мгновенный отклик UI; запись в main дебаунсится.
      set((s) => ({ settings: { ...s.settings, ...patch } }));
      // Смена autoHide/задержки применяется и к уже видимой реплике: перевзвод
      // таймера от текущего момента (выключение — реплика остаётся висеть). Если
      // фейд уже начался — не воскрешаем полупрозрачный текст, пусть дотухнет.
      if ((patch.autoHide !== undefined || patch.hideDelaySec !== undefined) && !get().hiding) {
        armAutoHide();
      }
      schedulePersist(patch);
    },

    showReply: (text) => {
      cancelTimers();
      set({ reply: text, hiding: false });
      armAutoHide();
    },

    clearReply: () => {
      cancelTimers();
      set({ reply: null, hiding: false });
    },
  };
});
