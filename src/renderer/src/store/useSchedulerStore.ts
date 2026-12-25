import { create } from 'zustand';

// Слой планировщика задач: тонкая Zustand-обёртка над IPC (`window.electronScheduler`,
// домен `scheduler:`). Держит список задач и действия, читающие/пишущие
// через main; мутаторы IPC возвращают свежий список — кладём его в стор без второго
// round-trip. UI (страница Scheduler + TaskCard) читает `tasks` и зовёт действия; ошибки
// для показа пользователю пробрасываем наружу (страница решает, где их отрисовать —
// глобальный Alert / formError модалки). Образец паттерна — useConnectorsStore.
//
// Типы выводим из API на window (единый источник — src/preload/api/scheduler.ts).

export type Task = Awaited<ReturnType<typeof window.electronScheduler.list>>[number];
export type NewTaskInput = Parameters<typeof window.electronScheduler.add>[0];
/** Входное расписание (add/update): для recurring — фазовые поля, anchor считает main. */
export type NewTaskSchedule = NewTaskInput['schedule'];

interface SchedulerState {
  /** Список задач (null — ещё не загружали). Свежий список кладут все мутаторы. */
  tasks: Task[] | null;

  refreshList: () => Promise<void>;
  add: (input: NewTaskInput) => Promise<void>;
  update: (id: string, input: NewTaskInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Запустить задачу немедленно. false → агент занят/без LLM (UI покажет подсказку). */
  runNow: (id: string) => Promise<boolean>;
}

export const useSchedulerStore = create<SchedulerState>((set) => ({
  tasks: null,

  refreshList: async () => set({ tasks: await window.electronScheduler.list() }),
  add: async (input) => set({ tasks: await window.electronScheduler.add(input) }),
  update: async (id, input) => set({ tasks: await window.electronScheduler.update(id, input) }),
  remove: async (id) => set({ tasks: await window.electronScheduler.delete(id) }),
  runNow: async (id) => {
    const started = await window.electronScheduler.runNow(id);
    // Успешный запуск меняет состояние задачи (once → Done) — ресинкаем список.
    if (started) set({ tasks: await window.electronScheduler.list() });
    return started;
  },
}));
