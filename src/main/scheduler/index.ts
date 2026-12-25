// ============================================
// Планировщик задач (хранилище + движок расписания)
// ============================================
// Эволюция напоминаний: напоминание — частный случай отложенной задачи
// («одиночная задача-проговаривание»). Задача несёт `title` (человеко-читаемый ярлык,
// безопасно проговаривать) + опциональные `instructions` (что СДЕЛАТЬ при живом
// срабатывании; пусто → просто проговорить title как напоминание) + `schedule`
// (одиночное `once` или регулярное `recurring`: «каждые N единиц» + якорь). Доставку
// ведёт САМ агент (LLM → TTS / агентский цикл), не системным уведомлением.
//
// Хранилище — ОТДЕЛЬНЫЙ electron-store (`name:'scheduler'` → workspace/scheduler.json
// рядом с config.json), синхронный, шейп на диске — `{ "tasks": [...] }`. При первом
// запуске однократно МИГРИРУЕМ старые напоминания из workspace/reminders.json (каждое →
// одиночная задача-проговаривание), данные не теряются.
//
// Доставка задания зависит от доступности компаньона.
//  - ЖИВОЕ (приложение запущено, агент доступен): директива агенту с title+instructions
//    → полный агентский цикл (инструменты, approval как обычно). Без instructions →
//    проговорить title как напоминание.
//  - ПРОСРОЧЕННОЕ-ОДИНОЧНОЕ (был выключен в момент dueAt): НЕ выполняем — агент
//    проговаривает СВОДКОЙ только title (instructions в LLM НЕ идут — иначе агент
//    начнёт выполнять действия пропущенной задачи!), предлагает открыть Планировщик и
//    запустить вручную; помечается delivered + missed. Догонка СОБЫТИЙНАЯ (agent:attach).
//  - ПРОСРОЧЕННОЕ-РЕГУЛЯРНОЕ (пропущено N тиков, пока был выключен): НЕ выполняем и НЕ
//    проговариваем (иначе спам) — молча пересчитываем nextRunAt на ближайшее будущее.

import Store from 'electron-store';
import { randomUUID } from 'node:crypto';
import { getWorkspaceDir } from '../paths';

/** Единица периодичности регулярной задачи (minute — минимальный шаг). */
export type RecurringUnit = 'minute' | 'hour' | 'day' | 'week' | 'month';

/**
 * Расписание задачи: одиночное (абсолютный момент) или регулярное.
 * Регулярное — «каждые `interval` `unit`», где фаза/старт цикла закодированы в `anchor`
 * (первое срабатывание, epoch ms): время суток, день недели и число месяца ВЫВОДЯТСЯ из
 * anchor, а interval задаёт шаг (любой N, не только пресет). Так «каждые 3 дня» / «раз в
 * 2 недели» выражаются единообразно. Фазовые поля (минута/час/день недели/число) живут
 * только на ГРАНИЦЕ (UI/инструмент) и сворачиваются в anchor через buildRecurringSchedule.
 */
export type TaskSchedule =
  | { type: 'once'; dueAt: number }
  | { type: 'recurring'; unit: RecurringUnit; interval: number; anchor: number };

/** Фазовые поля для построения регулярного расписания (вход от UI/инструмента). */
export interface RecurringParts {
  unit: RecurringUnit;
  /** Шаг ≥ 1: «каждые interval единиц». */
  interval: number;
  /** Минута (0–59) — у всех единиц (для minute — учитывается только в паре с hour). */
  minute: number;
  /**
   * Час (0–23). Для day/week/month — обязательное время суток. Для hour —
   * ОПЦИОНАЛЬНЫЙ стартовый час: задан → anchor = сегодня в hour:minute как фаза цикла
   * (трактовка A, выравнивание по времени старта); не задан → anchor = ближайшая :minute.
   * Для minute — тоже опциональное время старта (hour:minute вместе); не задан →
   * anchor = момент создания (первое срабатывание через interval минут).
   */
  hour?: number;
  /** День недели (0=Sun … 6=Sat) — для week. */
  weekday?: number;
  /** День месяца (1–31, кламп до длины месяца) — для month. */
  day?: number;
}

/** Одна задача планировщика. `nextRunAt`/`createdAt`/`*At` — epoch ms. */
export interface Task {
  id: string;
  /** Человеко-читаемый ярлык; безопасно проговаривать (overdue/карточка). */
  title: string;
  /** Что выполнить при живом срабатывании; пусто → проговорить title как напоминание. */
  instructions?: string;
  schedule: TaskSchedule;
  createdAt: number;
  /** Ближайшее срабатывание (для once === schedule.dueAt). */
  nextRunAt: number;
  /** once: сработала/проговорена. recurring: всегда false (переармится). */
  delivered: boolean;
  /**
   * once: пропущена — приложение было выключено в момент dueAt, задачу только объявили
   * в сводке пропущенных, а не выполнили (тул list_scheduled различает
   * «выполнена» и «пропущена»). Снимается ручным запуском и правкой задачи. У задач,
   * доставленных старыми версиями приложения, флага нет. Они считаются выполненными.
   */
  missed?: boolean;
  /** Когда проговорена/выполнена в последний раз (если delivered/recurring). */
  deliveredAt?: number;
  /** Последнее живое срабатывание (recurring). */
  lastRunAt?: number;
}

/**
 * Запрос на доставку задачи к оркестратору (он строит директиву и ведёт ход).
 *  - `live` — одна задача сработала вживую: агент выполняет instructions (или
 *    проговаривает title, если их нет);
 *  - `overdue` — сводка пропущенных одиночных задач: агент проговаривает ТОЛЬКО titles
 *    (instructions НЕ передаём — безопасность).
 */
export type ScheduledDelivery =
  | { kind: 'live'; title: string; instructions?: string }
  | { kind: 'overdue'; titles: string[] };

// Максимальная задержка setTimeout (~24.85 дней). Большие интервалы разбиваем на
// отрезки — иначе переполнение 32-битного int заставит Node сработать НЕМЕДЛЕННО.
const MAX_TIMEOUT_MS = 2_147_483_647;
// Повтор доставки, когда в момент срабатывания агент занят/на паузе/не готов (или
// окно Home ещё не подключено — актуально для стартовой сводки просроченных).
const DELIVERY_RETRY_MS = 20_000;

// Отдельное хранилище → workspace/scheduler.json (name отличает файл от config.json).
const store = new Store<{ tasks: Task[] }>({
  name: 'scheduler',
  cwd: getWorkspaceDir(),
});

// In-memory рабочая копия (наполняется initScheduler) + активные таймеры по id.
let tasks: Task[] = [];
const timers = new Map<string, ReturnType<typeof setTimeout>>();
// Единственный фолбэк-таймер ретрая стартовой сводки просроченных (чтобы повторные
// вызовы deliverOverdueTasks, напр. при переподключении Home, не плодили чейны).
let overdueRetryTimer: ReturnType<typeof setTimeout> | null = null;
// Доставщик (LLM → TTS / агентский цикл). Возвращает false, если сейчас доставить
// нельзя (агент занят/на паузе/нет LLM/нет окна) — повторяем позже. Инъектится из
// ipc/agent.ts (= Orchestrator.deliverScheduled за гейтом подключённого клиента).
let deliver: ((req: ScheduledDelivery) => boolean) | null = null;

/** Зарегистрировать доставщик задач (вызывается из ipc/agent.ts при старте). */
export function setTaskDeliveryHandler(fn: (req: ScheduledDelivery) => boolean): void {
  deliver = fn;
}

// ------------------------------------------------------------ расписание

function daysInMonth(year: number, month: number): number {
  // month: 0–11. Нулевой день следующего месяца = последний день текущего.
  return new Date(year, month + 1, 0).getDate();
}

/**
 * Первое срабатывание по фазовым полям, строго ПОСЛЕ `from`, в ЛОКАЛЬНОМ времени
 * (setHours/setDate работают в локальной зоне — это и нужно: «в 9:00» = локальные 9:00).
 * Это и есть `anchor` регулярной задачи (фаза/старт цикла), вычисляемый при создании.
 * Учитывает только фазу (минута/час/день недели/число), НЕ interval. DST/переполнение
 * месяца — на нативных сеттерах.
 */
function firstOccurrence(parts: RecurringParts, from: number): number {
  const minute = parts.minute;
  const hour = parts.hour ?? 0;

  if (parts.unit === 'minute') {
    // minute: фаза = опциональное время старта hour:minute (как у hour, трактовка A);
    // anchor может быть в прошлом — computeNextRun откатит к ближайшему будущему слоту.
    // Без времени старта anchor = «сейчас»: сетка от момента создания, первое
    // срабатывание строго через interval минут (computeNextRun вернёт from + период).
    if (parts.hour !== undefined) {
      const n = new Date(from);
      n.setHours(parts.hour, minute, 0, 0);
      return n.getTime();
    }
    return from;
  }

  if (parts.unit === 'hour') {
    const n = new Date(from);
    if (parts.hour !== undefined) {
      // Явный стартовый час: anchor = сегодня в hour:minute как ФАЗА/origin цикла (может
      // быть в прошлом). computeNextRun откатит к ближайшему будущему слоту — сетка
      // выравнивается по выбранному времени старта (трактовка A).
      n.setHours(parts.hour, minute, 0, 0);
    } else {
      // Без стартового часа (напр. агент «каждый час в :MM»): anchor = ближайшая :MM.
      n.setMinutes(minute, 0, 0);
      if (n.getTime() <= from) n.setHours(n.getHours() + 1);
    }
    return n.getTime();
  }

  if (parts.unit === 'day') {
    const n = new Date(from);
    n.setHours(hour, minute, 0, 0);
    if (n.getTime() <= from) n.setDate(n.getDate() + 1);
    return n.getTime();
  }

  if (parts.unit === 'week') {
    const weekday = parts.weekday ?? 0;
    const n = new Date(from);
    n.setHours(hour, minute, 0, 0);
    const delta = (weekday - n.getDay() + 7) % 7;
    n.setDate(n.getDate() + delta);
    if (n.getTime() <= from) n.setDate(n.getDate() + 7);
    return n.getTime();
  }

  // month
  const day = parts.day ?? 1;
  let n = new Date(from);
  n.setHours(hour, minute, 0, 0);
  n.setDate(Math.min(day, daysInMonth(n.getFullYear(), n.getMonth())));
  if (n.getTime() <= from) {
    // Следующий месяц: сперва setDate(1), чтобы setMonth не «перепрыгнул» из-за
    // короткого месяца (Jan 31 + setMonth → Mar), затем клампим день к его длине.
    n = new Date(from);
    n.setHours(hour, minute, 0, 0);
    n.setDate(1);
    n.setMonth(n.getMonth() + 1);
    n.setDate(Math.min(day, daysInMonth(n.getFullYear(), n.getMonth())));
  }
  return n.getTime();
}

/**
 * Построить регулярное расписание из фазовых полей: вычислить `anchor` (первое
 * срабатывание от `from`, по умолчанию сейчас) и зафиксировать unit/interval. Зовётся на
 * ГРАНИЦЕ — из IPC `scheduler:add` и инструмента `schedule_task`. Внутри храним только
 * `{unit, interval, anchor}`; фазу читаем из anchor.
 */
export function buildRecurringSchedule(
  parts: RecurringParts,
  from: number = Date.now(),
): TaskSchedule {
  return {
    type: 'recurring',
    unit: parts.unit,
    interval: Math.max(1, Math.floor(parts.interval)),
    anchor: firstOccurrence(parts, from),
  };
}

/**
 * Следующее срабатывание расписания строго ПОСЛЕ `from` (epoch ms). `once` —
 * фиксированный `dueAt`. `recurring` — `anchor + k·interval·unit`: для minute/hour шагаем
 * арифметикой длительности (ms), для day/week/month — по календарю (сохраняем локальное
 * время суток, для month клампим число к длине месяца). Шаг по календарю — короткий цикл
 * (число шагов = пропуски/interval, мало даже после долгого простоя).
 */
export function computeNextRun(schedule: TaskSchedule, from: number): number {
  if (schedule.type === 'once') return schedule.dueAt;
  if (schedule.anchor > from) return schedule.anchor;

  const interval = Math.max(1, Math.floor(schedule.interval));
  if (schedule.unit === 'minute' || schedule.unit === 'hour') {
    const period = interval * (schedule.unit === 'hour' ? 3_600_000 : 60_000);
    const k = Math.floor((from - schedule.anchor) / period) + 1;
    return schedule.anchor + k * period;
  }

  // day/week/month — календарный шаг, сохраняя локальное время суток.
  const targetDay = new Date(schedule.anchor).getDate(); // для month-клампа (исходное число)
  const work = new Date(schedule.anchor);
  let guard = 0;
  while (work.getTime() <= from && guard < 100_000) {
    if (schedule.unit === 'day') {
      work.setDate(work.getDate() + interval);
    } else if (schedule.unit === 'week') {
      work.setDate(work.getDate() + interval * 7);
    } else {
      // month: setDate(1) перед setMonth (избегаем перескока), затем кламп числа.
      work.setDate(1);
      work.setMonth(work.getMonth() + interval);
      work.setDate(Math.min(targetDay, daysInMonth(work.getFullYear(), work.getMonth())));
    }
    guard++;
  }
  return work.getTime();
}

// ------------------------------------------------------------ persist / load

// Нормализация записи задачи из store (терпимо к частичным/старым полям).
function normalizeTask(x: unknown): Task | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.title !== 'string' || typeof r.createdAt !== 'number') {
    return null;
  }
  // Старый nextRunAt (если был) служит и значением, и якорем при миграции регулярного
  // расписания со старого формата (он был валидным срабатыванием той фазы).
  const rawNext = typeof r.nextRunAt === 'number' ? r.nextRunAt : Date.now();
  const schedule = normalizeSchedule(r.schedule) ?? migrateOldRecurring(r.schedule, rawNext);
  if (!schedule) return null;
  const nextRunAt =
    typeof r.nextRunAt === 'number' ? r.nextRunAt : computeNextRun(schedule, Date.now());
  return {
    id: r.id,
    title: r.title,
    ...(typeof r.instructions === 'string' && r.instructions.trim()
      ? { instructions: r.instructions }
      : {}),
    schedule,
    createdAt: r.createdAt,
    nextRunAt,
    delivered: typeof r.delivered === 'boolean' ? r.delivered : false,
    ...(r.missed === true ? { missed: true } : {}),
    ...(typeof r.deliveredAt === 'number' ? { deliveredAt: r.deliveredAt } : {}),
    ...(typeof r.lastRunAt === 'number' ? { lastRunAt: r.lastRunAt } : {}),
  };
}

function normalizeSchedule(x: unknown): TaskSchedule | null {
  if (!x || typeof x !== 'object') return null;
  const s = x as Record<string, unknown>;
  if (s.type === 'once' && typeof s.dueAt === 'number') {
    return { type: 'once', dueAt: s.dueAt };
  }
  if (
    s.type === 'recurring' &&
    (s.unit === 'minute' ||
      s.unit === 'hour' ||
      s.unit === 'day' ||
      s.unit === 'week' ||
      s.unit === 'month') &&
    typeof s.interval === 'number' &&
    typeof s.anchor === 'number'
  ) {
    return {
      type: 'recurring',
      unit: s.unit,
      interval: Math.max(1, Math.floor(s.interval)),
      anchor: s.anchor,
    };
  }
  return null;
}

/**
 * Переход со старого формата регулярного расписания
 * `{every, minute, hour?, weekday?, day?}` в новый `{unit, interval, anchor}`. anchor
 * берём из прежнего `nextRunAt` (валидное срабатывание той фазы), interval = 1. Вызывается,
 * когда normalizeSchedule не распознал новый формат.
 */
function migrateOldRecurring(x: unknown, anchorHint: number): TaskSchedule | null {
  if (!x || typeof x !== 'object') return null;
  const s = x as Record<string, unknown>;
  if (
    s.type === 'recurring' &&
    (s.every === 'hour' || s.every === 'day' || s.every === 'week' || s.every === 'month')
  ) {
    return { type: 'recurring', unit: s.every, interval: 1, anchor: anchorHint };
  }
  return null;
}

function load(): Task[] {
  return store
    .get('tasks', [])
    .map(normalizeTask)
    .filter((t): t is Task => t !== null);
}

function persist(): void {
  store.set('tasks', tasks);
}

/**
 * Однократная миграция старых напоминаний (workspace/reminders.json) в задачи. Каждое
 * напоминание `{id,text,dueAt,createdAt,delivered,deliveredAt}` → одиночная
 * задача-проговаривание (title = text, без instructions). Вызывается, только если в
 * scheduler-store ещё НЕТ ключа `tasks` (т.е. самый первый запуск планировщика).
 */
function migrateFromReminders(): Task[] {
  try {
    const legacy = new Store<{ reminders: unknown[] }>({
      name: 'reminders',
      cwd: getWorkspaceDir(),
    });
    const old = legacy.get('reminders', []);
    const migrated: Task[] = [];
    for (const x of old) {
      if (!x || typeof x !== 'object') continue;
      const r = x as Record<string, unknown>;
      if (
        typeof r.id !== 'string' ||
        typeof r.text !== 'string' ||
        typeof r.dueAt !== 'number' ||
        typeof r.createdAt !== 'number'
      ) {
        continue;
      }
      migrated.push({
        id: r.id,
        title: r.text,
        schedule: { type: 'once', dueAt: r.dueAt },
        createdAt: r.createdAt,
        nextRunAt: r.dueAt,
        delivered: typeof r.delivered === 'boolean' ? r.delivered : false,
        ...(typeof r.deliveredAt === 'number' ? { deliveredAt: r.deliveredAt } : {}),
      });
    }
    return migrated;
  } catch (e) {
    console.error('[scheduler] migrateFromReminders failed:', e);
    return [];
  }
}

// ------------------------------------------------------------ таймеры

function clearTimer(id: string): void {
  const t = timers.get(id);
  if (t) {
    clearTimeout(t);
    timers.delete(id);
  }
}

// Взвести таймер срабатывания на task.nextRunAt. Долгую задержку разбиваем: просыпаемся
// через MAX_TIMEOUT_MS и перевзводимся, пока не дойдём до момента в пределах отрезка.
function armTimer(task: Task): void {
  clearTimer(task.id);
  const schedule = (): void => {
    const delay = task.nextRunAt - Date.now();
    if (delay <= MAX_TIMEOUT_MS) {
      timers.set(
        task.id,
        setTimeout(() => fire(task.id), Math.max(0, delay)),
      );
    } else {
      timers.set(task.id, setTimeout(schedule, MAX_TIMEOUT_MS));
    }
  };
  schedule();
}

// missed — задачи объявлены сводкой пропущенных, а не выполнены (deliverOverdueTasks).
// Выполнение (живое или ручное) флаг снимает.
function markDelivered(targets: Task[], missed = false): void {
  const now = Date.now();
  for (const t of targets) {
    t.delivered = true;
    t.deliveredAt = now;
    if (missed) {
      t.missed = true;
    } else {
      delete t.missed;
    }
  }
  persist();
}

// Перевести регулярную задачу на следующее срабатывание и переармить. Якорь пересчёта —
// max(сейчас; только что отработавший слот), а НЕ голый Date.now(): armTimer считает
// задержку от настенных часов, но setTimeout отмеряет МОНОТОННУЮ длительность, и при
// дрейфе настенных часов (NTP) выстрел ложится на десятки мс РАНЬШЕ nextRunAt. Тогда
// «строго после сейчас» возвращает тот же самый слот — задача перевзводится на уже
// прошедший момент и доставляется второй раз при повторной попытке.
// Берём максимум, чтобы даже при раннем срабатывании отсчитывать
// следующий интервал от планового времени.
function rescheduleRecurring(task: Task): void {
  task.nextRunAt = computeNextRun(task.schedule, Math.max(Date.now(), task.nextRunAt));
  persist();
  armTimer(task);
}

/**
 * Срабатывание одной задачи (живой таймер). Once: доставить (live), при успехе пометить
 * delivered. Recurring: доставить (live), при успехе зафиксировать lastRunAt и
 * пересчитать nextRunAt; «нельзя сейчас» (агент занят/не готов) → повторить позже, не
 * теряя и (для recurring) НЕ сдвигая расписание до успешной доставки.
 */
function fire(id: string): void {
  timers.delete(id);
  const task = tasks.find((x) => x.id === id);
  if (!task) return; // удалена, пока ждал таймер

  if (task.schedule.type === 'once') {
    if (task.delivered) return; // уже проговорена/выполнена
    if (deliver?.({ kind: 'live', title: task.title, instructions: task.instructions }) ?? false) {
      markDelivered([task]);
      console.log(`[scheduler] delivered once ${id}`);
    } else {
      timers.set(
        id,
        setTimeout(() => fire(id), DELIVERY_RETRY_MS),
      );
    }
    return;
  }

  // recurring
  if (deliver?.({ kind: 'live', title: task.title, instructions: task.instructions }) ?? false) {
    task.lastRunAt = Date.now();
    rescheduleRecurring(task);
    console.log(
      `[scheduler] delivered recurring ${id}; next at ${new Date(task.nextRunAt).toISOString()}`,
    );
  } else {
    timers.set(
      id,
      setTimeout(() => fire(id), DELIVERY_RETRY_MS),
    );
  }
}

/**
 * Догнать просроченные ОДИНОЧНЫЕ задачи (пропущенные, пока приложение было закрыто)
 * ОДНОЙ сводкой — агент проговаривает только их titles (instructions НЕ передаём!).
 * Регулярные сюда не попадают: их пропуски молча пересчитываются в initScheduler.
 * Вызывается СОБЫТИЙНО из agent:attach. «Нельзя сейчас» → единственный 20с-ретрай.
 */
export function deliverOverdueTasks(): void {
  if (overdueRetryTimer) {
    clearTimeout(overdueRetryTimer);
    overdueRetryTimer = null;
  }
  const now = Date.now();
  const overdue = tasks.filter(
    (t) => !t.delivered && t.schedule.type === 'once' && t.nextRunAt <= now,
  );
  if (overdue.length === 0) return;
  if (deliver?.({ kind: 'overdue', titles: overdue.map((t) => t.title) }) ?? false) {
    markDelivered(overdue, true);
    console.log(`[scheduler] delivered overdue summary (${overdue.length})`);
  } else {
    overdueRetryTimer = setTimeout(() => {
      overdueRetryTimer = null;
      deliverOverdueTasks();
    }, DELIVERY_RETRY_MS);
  }
}

/**
 * Загрузить задачи (с однократной миграцией старых напоминаний) и развести по
 * состоянию: будущие одиночные непроговорённые — ре-арм; просроченные одиночные — ждут
 * deliverOverdueTasks (по agent:attach); регулярные — если nextRunAt в прошлом (пропуски
 * за время простоя), молча пересчитать на ближайшее будущее, затем ре-арм. Зовётся один
 * раз при старте (после регистрации IPC). Не бросает.
 */
export function initScheduler(): void {
  try {
    if (!store.has('tasks')) {
      // Самый первый запуск планировщика — мигрируем старые напоминания (если были).
      tasks = migrateFromReminders();
      persist(); // фиксируем ключ `tasks` → миграция больше не повторится
      if (tasks.length) console.log(`[scheduler] migrated ${tasks.length} reminder(s) → tasks`);
    } else {
      tasks = load();
    }

    const now = Date.now();
    let armed = 0;
    let overdue = 0;
    let rescheduled = 0;
    for (const t of tasks) {
      if (t.schedule.type === 'recurring') {
        // Регулярные не «доставляются как просроченные» — пропуски за простой молча
        // пересчитываем на ближайшее будущее.
        if (t.nextRunAt <= now) {
          t.nextRunAt = computeNextRun(t.schedule, now);
          rescheduled++;
        }
        armTimer(t);
        armed++;
        continue;
      }
      if (t.delivered) continue;
      if (t.nextRunAt > now) {
        armTimer(t);
        armed++;
      } else {
        overdue++;
      }
    }
    if (rescheduled) persist();
    console.log(
      `[scheduler] loaded ${tasks.length}; armed ${armed}; overdue-once ${overdue} ` +
        `(delivered on attach); recurring-rescheduled ${rescheduled}`,
    );
  } catch (e) {
    console.error('[scheduler] initScheduler failed:', e);
  }
}

// ------------------------------------------------------------ CRUD / ручной запуск

/** Создать и взвести задачу (зовут инструменты set_reminder/schedule_task и UI). */
export function addTask(input: {
  title: string;
  instructions?: string;
  schedule: TaskSchedule;
}): Task {
  const now = Date.now();
  const nextRunAt = computeNextRun(input.schedule, now);
  const instructions = input.instructions?.trim() || undefined;

  // Дедуп одиночных: уже есть НЕпроговорённая задача с тем же title+instructions и почти
  // тем же временем (±1 мин) → возвращаем её, не плодим дубль (защита от зацикливания
  // модели, как было у напоминаний). Регулярные не дедупим по времени.
  if (input.schedule.type === 'once') {
    const dup = tasks.find(
      (t) =>
        !t.delivered &&
        t.schedule.type === 'once' &&
        t.title === input.title &&
        (t.instructions ?? '') === (instructions ?? '') &&
        Math.abs(t.nextRunAt - nextRunAt) < 60_000,
    );
    if (dup) return dup;
  }

  const task: Task = {
    id: randomUUID(),
    title: input.title,
    ...(instructions ? { instructions } : {}),
    schedule: input.schedule,
    createdAt: now,
    nextRunAt,
    delivered: false,
  };
  tasks.push(task);
  persist();
  armTimer(task);
  return task;
}

/**
 * Обновить существующую задачу (редактирование из UI): заменить
 * title/instructions/schedule, пересчитать nextRunAt и переармить таймер. Правка
 * «оживляет» выполненную once-задачу (delivered сбрасывается — так её можно
 * перепоставить на новое время); lastRunAt (история живых запусков recurring) сохраняем.
 * Бросает, если задачи нет (reject invoke → UI покажет ошибку).
 */
export function updateTask(input: {
  id: string;
  title: string;
  instructions?: string;
  schedule: TaskSchedule;
}): Task {
  const task = tasks.find((t) => t.id === input.id);
  if (!task) throw new Error(`task not found: ${input.id}`);
  const instructions = input.instructions?.trim() || undefined;
  task.title = input.title;
  if (instructions) {
    task.instructions = instructions;
  } else {
    delete task.instructions;
  }
  task.schedule = input.schedule;
  task.nextRunAt = computeNextRun(input.schedule, Date.now());
  task.delivered = false;
  delete task.missed;
  delete task.deliveredAt;
  persist();
  armTimer(task);
  return task;
}

/** Список задач (UI и тул list_scheduled) — свежесозданные сверху (как список сессий/напоминаний). */
export function listTasks(): Task[] {
  return [...tasks].sort((a, b) => b.createdAt - a.createdAt);
}

/** Удалить задачу (из хранилища и из таймеров) — из UI. */
export function deleteTask(id: string): void {
  clearTimer(id);
  const before = tasks.length;
  tasks = tasks.filter((t) => t.id !== id);
  if (tasks.length !== before) persist();
}

/**
 * Запустить задачу НЕМЕДЛЕННО вручную (кнопка «Run now» в UI): живое выполнение
 * instructions (или проговаривание title) прямо сейчас, независимо от расписания.
 * Одиночную — помечаем delivered и снимаем таймер (выполнена досрочно). Регулярную —
 * фиксируем lastRunAt, расписание НЕ трогаем (разовый запуск). Возвращает false, если
 * сейчас выполнить нельзя (агент занят/на паузе/нет LLM) — UI покажет сообщение.
 */
export function runTask(id: string): boolean {
  const task = tasks.find((x) => x.id === id);
  if (!task) return false;
  if (!(deliver?.({ kind: 'live', title: task.title, instructions: task.instructions }) ?? false)) {
    return false;
  }
  if (task.schedule.type === 'once') {
    clearTimer(id);
    // Пропущенная, запущенная вручную, становится выполненной (missed снимается).
    if (!task.delivered || task.missed) markDelivered([task]);
  } else {
    task.lastRunAt = Date.now();
    persist();
  }
  return true;
}
