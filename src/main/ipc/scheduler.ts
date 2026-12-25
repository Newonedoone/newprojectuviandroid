import { ipcMain } from 'electron';
import {
  listTasks,
  addTask,
  updateTask,
  deleteTask,
  runTask,
  buildRecurringSchedule,
  type Task,
  type TaskSchedule,
  type RecurringUnit,
} from '../scheduler';

// IPC планировщика (домен `scheduler:`). В отличие от старых напоминаний
// (только list/delete — их ставил только агент), задачи может СОЗДАВАТЬ и РЕДАКТИРОВАТЬ
// пользователь из UI, поэтому есть `add`/`update`. main владеет хранилищем
// (workspace/scheduler.json) и таймерами; renderer (страница Scheduler) показывает/
// создаёт/правит/удаляет/запускает. Валидация на границе: для once renderer присылает
// готовый dueAt (epoch ms); для recurring — фазовые поля (unit/interval/minute/hour?/
// weekday?/day?), а anchor считает main через buildRecurringSchedule (вся логика
// расписания — в одном месте). Мутаторы возвращают свежий Task[] — renderer-стор кладёт
// его сразу, без второго round-trip (паттерн Connectors).

// Разобрать и провалидировать расписание из renderer. Бросок reject'ит invoke.
function parseSchedule(x: unknown): TaskSchedule {
  if (!x || typeof x !== 'object') throw new Error('schedule is required');
  const s = x as Record<string, unknown>;

  if (s.type === 'once') {
    if (typeof s.dueAt !== 'number' || !Number.isFinite(s.dueAt)) {
      throw new Error('once schedule requires a numeric dueAt (epoch ms)');
    }
    return { type: 'once', dueAt: s.dueAt };
  }

  if (s.type === 'recurring') {
    const unit = s.unit;
    if (
      unit !== 'minute' &&
      unit !== 'hour' &&
      unit !== 'day' &&
      unit !== 'week' &&
      unit !== 'month'
    ) {
      throw new Error('recurring schedule requires unit: minute|hour|day|week|month');
    }
    if (typeof s.interval !== 'number' || s.interval < 1) {
      throw new Error('recurring interval must be a positive integer');
    }
    if (typeof s.minute !== 'number' || s.minute < 0 || s.minute > 59) {
      throw new Error('recurring minute must be 0–59');
    }
    const parts: Parameters<typeof buildRecurringSchedule>[0] = {
      unit: unit as RecurringUnit,
      interval: Math.floor(s.interval),
      minute: Math.floor(s.minute),
    };
    // hour: для day/week/month — обязательное время суток; для minute/hour — опциональный
    // стартовый час (время старта/фаза, трактовка A). UI для minute/hour присылает его.
    if (unit === 'minute' || unit === 'hour') {
      if (s.hour !== undefined) {
        if (typeof s.hour !== 'number' || s.hour < 0 || s.hour > 23) {
          throw new Error('recurring hour must be 0–23');
        }
        parts.hour = Math.floor(s.hour);
      }
    } else {
      if (typeof s.hour !== 'number' || s.hour < 0 || s.hour > 23) {
        throw new Error('recurring hour must be 0–23');
      }
      parts.hour = Math.floor(s.hour);
    }
    if (unit === 'week') {
      if (typeof s.weekday !== 'number' || s.weekday < 0 || s.weekday > 6) {
        throw new Error('weekly schedule requires weekday 0–6');
      }
      parts.weekday = Math.floor(s.weekday);
    }
    if (unit === 'month') {
      if (typeof s.day !== 'number' || s.day < 1 || s.day > 31) {
        throw new Error('monthly schedule requires day 1–31');
      }
      parts.day = Math.floor(s.day);
    }
    return buildRecurringSchedule(parts);
  }

  throw new Error('invalid schedule type');
}

// Разобрать общий вход add/update: {title, instructions?, schedule}.
function parseTaskInput(input: unknown): {
  title: string;
  instructions?: string;
  schedule: TaskSchedule;
} {
  if (!input || typeof input !== 'object') throw new Error('task input is required');
  const o = input as Record<string, unknown>;
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (!title) throw new Error('title must be a non-empty string');
  const instructions =
    typeof o.instructions === 'string' && o.instructions.trim() ? o.instructions.trim() : undefined;
  const schedule = parseSchedule(o.schedule);
  return { title, instructions, schedule };
}

export function registerSchedulerHandlers(): void {
  ipcMain.handle('scheduler:list', (): Task[] => listTasks());

  // Создать задачу из UI (валидация на границе). Возвращает свежий список.
  ipcMain.handle('scheduler:add', (_event, input: unknown): Task[] => {
    addTask(parseTaskInput(input));
    return listTasks();
  });

  // Обновить задачу из UI (модалка Edit). Возвращает свежий список.
  ipcMain.handle('scheduler:update', (_event, id: unknown, input: unknown): Task[] => {
    if (typeof id !== 'string') throw new Error('task id must be a string');
    updateTask({ id, ...parseTaskInput(input) });
    return listTasks();
  });

  // deleteTask/runTask синхронные (electron-store): бросок reject'ит invoke; возврат —
  // resolve. preload типизирует Promise.
  ipcMain.handle('scheduler:delete', (_event, id: unknown): Task[] => {
    if (typeof id !== 'string') throw new Error('task id must be a string');
    deleteTask(id);
    return listTasks();
  });

  // Ручной запуск задачи немедленно. Возвращает false, если агент сейчас занят/без LLM.
  ipcMain.handle('scheduler:runNow', (_event, id: unknown): boolean => {
    if (typeof id !== 'string') throw new Error('task id must be a string');
    return runTask(id);
  });
}
