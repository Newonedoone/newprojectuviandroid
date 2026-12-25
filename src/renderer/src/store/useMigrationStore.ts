import { create } from 'zustand';

// Миграционный мостик смены подписи macOS:
// тонкий адаптер над window.electronMigration (паттерн «стор = IPC-обёртка»).
// В обычных релизах main отдаёт armed:false — плашка не рендерится вовсе.

type MigrationState = Awaited<ReturnType<Window['electronMigration']['getState']>>;

interface MigrationStore extends MigrationState {
  /** Пользователь закрыл плашку крестиком (сессионное; вернётся при перезапуске). */
  dismissed: boolean;
  /** Подписаться на события main + догнать текущее состояние. Идемпотентно. */
  init: () => void;
  /** Кнопка Download. */
  download: () => void;
  /** Кнопка «Install». */
  install: () => void;
  /** Закрыть плашку (крестик). */
  dismiss: () => void;
}

let initialized = false;

export const useMigrationStore = create<MigrationStore>()((set) => ({
  armed: false,
  phase: 'offer',
  progress: 0,
  dismissed: false,

  init: () => {
    if (initialized) return;
    initialized = true;
    window.electronMigration.onChanged((state) => set(state));
    void window.electronMigration.getState().then((state) => set(state));
  },

  download: () => {
    void window.electronMigration.download();
  },

  install: () => {
    void window.electronMigration.install();
  },

  dismiss: () => set({ dismissed: true }),
}));
