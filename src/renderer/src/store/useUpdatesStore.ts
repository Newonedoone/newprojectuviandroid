import { create } from 'zustand';

// Автообновление: тонкий адаптер над window.electronUpdates
// (паттерн «стор = IPC-обёртка»). Тип состояния выводим из API на window —
// единый источник в src/preload/api/updates.ts, формы не дублируются.

type UpdatesState = Awaited<ReturnType<Window['electronUpdates']['getState']>>;

interface UpdatesStore extends UpdatesState {
  /**
   * Пользователь закрыл плашку крестиком до конца сессии. Установку по-прежнему
   * можно запустить через меню трея или компаньона.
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

export const useUpdatesStore = create<UpdatesStore>()((set, get) => {
  let initialized = false;

  const apply = (next: UpdatesState): void => {
    const versionChanged = next.version !== null && next.version !== get().version;
    set(versionChanged ? { ...next, dismissed: false } : next);
  };

  return {
    status: 'idle',
    version: null,
    dismissed: false,

    init: () => {
      if (initialized) return;
      initialized = true;
      const initial = get();
      window.electronUpdates.onChanged(apply);
      void window.electronUpdates.getState().then((snapshot) => {
        // Запоздалый снимок не должен отменять уже полученное событие установки.
        if (get() === initial) apply(snapshot);
      });
    },

    installNow: () => {
      if (get().status !== 'downloaded') return;
      // Показываем индикатор сразу. На Linux main может ждать ответа на запрос пароля.
      set({ status: 'installing' });
      void window.electronUpdates.installNow().catch((error: unknown) => {
        console.error('[updater] install request failed:', error);
        if (get().status === 'installing') set({ status: 'downloaded' });
      });
    },

    dismiss: () => set({ dismissed: true }),
  };
});
