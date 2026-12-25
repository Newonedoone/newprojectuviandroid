import { create } from 'zustand';

// Автообновление: тонкий адаптер над window.electronUpdates
// (паттерн «стор = IPC-обёртка»). Тип состояния выводим из API на window —
// единый источник в src/preload/api/updates.ts, формы не дублируются.

type UpdatesState = Awaited<ReturnType<Window['electronUpdates']['getState']>>;

interface UpdatesStore extends UpdatesState {
  /**
   * Пользователь закрыл плашку крестиком (сессионное, не персистится): плашка
   * прячется до конца сессии, установка при выходе и пункт трея остаются.
   * Сбрасывается, если скачалась ещё более новая версия (другой version).
   */
  dismissed: boolean;
  /** Подписаться на события main + догнать текущее состояние. Идемпотентно. */
  init: () => void;
  /** Установить скачанное обновление сейчас (перезапуск приложения). */
  installNow: () => void;
  /** Закрыть плашку (крестик). */
  dismiss: () => void;
}

let initialized = false;

export const useUpdatesStore = create<UpdatesStore>()((set, get) => ({
  status: 'idle',
  version: null,
  dismissed: false,

  init: () => {
    if (initialized) return;
    initialized = true;
    const apply = (state: UpdatesState): void => {
      // Новая версия поверх закрытой плашки — показать снова.
      const versionChanged = state.version !== null && state.version !== get().version;
      set(versionChanged ? { ...state, dismissed: false } : state);
    };
    window.electronUpdates.onChanged(apply);
    void window.electronUpdates.getState().then(apply);
  },

  installNow: () => {
    void window.electronUpdates.installNow();
  },

  dismiss: () => set({ dismissed: true }),
}));
