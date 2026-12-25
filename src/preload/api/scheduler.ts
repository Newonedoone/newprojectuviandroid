import { ipcRenderer } from 'electron';

// Планировщик задач (зеркало src/main/ipc/scheduler.ts, домен `scheduler:`).
// main владеет хранилищем (workspace/scheduler.json) и таймерами; renderer (страница
// Scheduler) показывает список, создаёт/правит/удаляет/запускает задачи. Типы
// самодостаточны (renderer не импортирует src/main — composite-проекты разведены),
// структурно повторяют Task/TaskSchedule из src/main/scheduler. Мутаторы возвращают
// свежий Task[] (паттерн Connectors) — стор кладёт его без второго round-trip.

/** Единица периодичности регулярной задачи (minute — минимальный шаг). */
export type RecurringUnit = 'minute' | 'hour' | 'day' | 'week' | 'month';

/**
 * ХРАНИМОЕ расписание (возвращает list): регулярное — `{unit, interval, anchor}`, где
 * фаза (время/день недели/число) выводится из anchor (первое срабатывание, epoch ms).
 */
export type TaskSchedule =
  | { type: 'once'; dueAt: number }
  | { type: 'recurring'; unit: RecurringUnit; interval: number; anchor: number };

/**
 * ВХОДНОЕ расписание (передаём в add): для once — готовый dueAt (epoch ms); для
 * recurring — фазовые поля, по которым main посчитает anchor (вся логика расписания —
 * в main, renderer её не дублирует).
 */
export type NewTaskSchedule =
  | { type: 'once'; dueAt: number }
  | {
      type: 'recurring';
      unit: RecurringUnit;
      interval: number; // ≥ 1
      minute: number; // 0–59
      hour?: number; // 0–23 (day/week/month — обязателен; minute/hour — время старта)
      weekday?: number; // 0–6 (week)
      day?: number; // 1–31 (month)
    };

/** Одна задача планировщика; nextRunAt/createdAt/*At — epoch ms. */
export interface Task {
  id: string;
  title: string;
  instructions?: string;
  schedule: TaskSchedule;
  createdAt: number;
  nextRunAt: number;
  delivered: boolean;
  /** once: пропущена (объявлена сводкой пропущенных, не выполнена). */
  missed?: boolean;
  deliveredAt?: number;
  lastRunAt?: number;
}

/** Вход создания задачи из UI (title обязателен, schedule валидируется в main). */
export interface NewTaskInput {
  title: string;
  instructions?: string;
  schedule: NewTaskSchedule;
}

export const schedulerApi = {
  list: () => ipcRenderer.invoke('scheduler:list') as Promise<Task[]>,
  add: (input: NewTaskInput) => ipcRenderer.invoke('scheduler:add', input) as Promise<Task[]>,
  update: (id: string, input: NewTaskInput) =>
    ipcRenderer.invoke('scheduler:update', id, input) as Promise<Task[]>,
  delete: (id: string) => ipcRenderer.invoke('scheduler:delete', id) as Promise<Task[]>,
  // false → агент сейчас занят/на паузе/без LLM (UI покажет подсказку «попробуйте позже»).
  runNow: (id: string) => ipcRenderer.invoke('scheduler:runNow', id) as Promise<boolean>,
};

export type SchedulerApi = typeof schedulerApi;
