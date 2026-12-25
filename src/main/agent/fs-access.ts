// ============================================
// FS ACCESS — разрешённые папки для встроенных файловых инструментов
// ============================================
// Профиль хранит список корней в agentFsRoots. Пользователь меняет его в UI
// «Settings → Security → File access». Разрешение на вызов инструмента не
// отменяет проверку пути.
// Для чтения проверяем существующий путь после realpath. Для записи и удаления
// проверяем родительскую папку и саму цель. При копировании и перемещении
// проверяем и источник, и место назначения (resolveCopyMoveDest).
//
// Кросс-платформенность: дефолтные папки резолвим через `app.getPath` (Desktop/
// Documents/Downloads на любой ОС), пути НЕ хардкодим. Сравнение путей —
// регистронезависимое на macOS/Windows, регистрозависимое на Linux.

import { app } from 'electron';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { store } from '../store';

// На macOS и Windows ФС регистронезависима — пути сравниваем в нижнем регистре,
// чтобы «/Users/x/Desktop» и «/users/x/desktop» считались одной папкой. Linux —
// регистрозависим, оставляем как есть.
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

/** Нормализовать путь для сравнения: убрать хвостовой разделитель + регистр (по ОС). */
function normForCompare(p: string): string {
  const n = path.normalize(p).replace(/[\\/]+$/, '');
  return CASE_INSENSITIVE ? n.toLowerCase() : n;
}

/** Два пути указывают на одну директорию (с учётом регистра ОС)? */
export function samePath(a: string, b: string): boolean {
  return normForCompare(a) === normForCompare(b);
}

/**
 * Развернуть ведущую тильду (`~` / `~/...`) в домашнюю папку. Node сам тильду НЕ понимает,
 * а модель может прислать `~/Desktop/…` (без разворачивания такой save_as
 * считался относительным именем). Только ведущая тильда — `~x`-логины не поддерживаем.
 * `~\` — только на Windows: на POSIX бэкслеш — легальный символ имени файла, а не разделитель.
 */
export function expandTilde(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || (process.platform === 'win32' && p.startsWith('~\\'))) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

/** Результат нормализации пользовательского пути (до realpath/containment). */
export type NormalizeResult = { ok: true; abs: string } | { ok: false; error: string };

/**
 * Убираем пробелы по краям, раскрываем тильду и требуем абсолютный путь.
 * Иначе path.resolve('.') выберет рабочую папку процесса. В dev это корень
 * проекта, который сам может лежать внутри разрешённого рабочего стола.
 */
export function normalizeInputPath(input: string): NormalizeResult {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, error: 'Path is empty.' };
  const expanded = expandTilde(raw);
  if (!path.isAbsolute(expanded)) {
    // Пример пути в ошибке — родной для текущей ОС (модель повторит именно его форму).
    const example = path.join(os.homedir(), 'Desktop', 'file.txt');
    return {
      ok: false,
      error: `Relative paths are not supported — use an absolute path (like ${example}) or one starting with "~/".`,
    };
  }
  // resolve на абсолютном пути схлопывает `..`/`.`-сегменты (от cwd не зависит).
  return { ok: true, abs: path.resolve(expanded) };
}

/**
 * Дефолтные корни при первом запуске — Desktop + Documents + Downloads (решение
 * пользователя). Резолвим через `app.getPath` (кросс-платформенно); отсутствующие
 * на конкретной ОС/конфигурации папки тихо пропускаем.
 */
function defaultRoots(): string[] {
  const names = ['desktop', 'documents', 'downloads'] as const;
  const out: string[] = [];
  for (const name of names) {
    try {
      const p = app.getPath(name);
      if (p) out.push(p);
    } catch {
      // папки может не быть (напр. отдельные Linux-конфиги) — пропускаем
    }
  }
  return out;
}

/**
 * Текущий белый список корней. Семантика «не задано» vs «пусто»:
 * - ключ `undefined` (первый запуск) → сидим дефолты [Desktop, Documents, Downloads]
 *   и ПЕРСИСТИМ (чтобы пользователь сразу видел их в таблице настроек);
 * - явный `[]` (пользователь удалил все) → уважаем, НЕ воскрешаем дефолт.
 */
export function getAgentFsRoots(): string[] {
  const v = store.get('agentFsRoots');
  if (Array.isArray(v)) {
    return v.filter((x): x is string => typeof x === 'string');
  }
  const seeded = defaultRoots();
  store.set('agentFsRoots', seeded);
  return seeded;
}

/** Результат добавления корня (валидация — ожидаемые пользовательские ошибки, не throw). */
export type AddFsRootResult = { ok: true; roots: string[] } | { ok: false; error: string };

/**
 * Добавить корень в белый список (по выбору директории или ручному вводу). Валидируем
 * на стороне main: путь существует, это директория (не файл), нормализуем через
 * realpath (раскрываем симлинки — каноничная форма для последующего containment-чека).
 * Дубли (тот же путь) — no-op c `ok:true`.
 */
export async function addAgentFsRoot(input: string): Promise<AddFsRootResult> {
  const n = normalizeInputPath(input);
  if (!n.ok) return { ok: false, error: n.error };

  let real: string;
  try {
    real = await fsp.realpath(n.abs);
  } catch {
    return { ok: false, error: 'That path does not exist.' };
  }

  let isDir = false;
  try {
    isDir = (await fsp.stat(real)).isDirectory();
  } catch {
    return { ok: false, error: 'That path could not be read.' };
  }
  if (!isDir) return { ok: false, error: 'That path is a file — choose a folder.' };

  const roots = getAgentFsRoots();
  if (roots.some((r) => samePath(r, real))) {
    return { ok: true, roots }; // уже в списке — не плодим дубль
  }
  const next = [...roots, real];
  store.set('agentFsRoots', next);
  return { ok: true, roots: next };
}

/** Убрать корень из белого списка (крестик в таблице настроек). Возвращает новый список. */
export function removeAgentFsRoot(target: string): string[] {
  const next = getAgentFsRoots().filter((r) => !samePath(r, target));
  store.set('agentFsRoots', next);
  return next;
}

// ============================================
// CONTAINMENT — граница доступа для ФС-инструментов
// ============================================

/** `target` лежит внутри `root` (или равен ему)? Сравнение нормализованных путей (по ОС). */
export function isWithin(root: string, target: string): boolean {
  const r = normForCompare(root);
  const t = normForCompare(target);
  return t === r || t.startsWith(r + path.sep);
}

/**
 * Разрешённые корни в каноничной форме (realpath), только существующие. realpath
 * раскрывает симлинки — сравнение идёт по реальным путям и для корня, и для цели,
 * поэтому симлинк-побег невозможен. Удалённые папки тихо пропускаем.
 */
export async function getExistingRealRoots(): Promise<string[]> {
  const out: string[] = [];
  for (const r of getAgentFsRoots()) {
    try {
      out.push(await fsp.realpath(r));
    } catch {
      // корень удалён/недоступен — пропускаем (UI пусть чистит, инструменту не падать)
    }
  }
  return out;
}

/** Результат проверки пути на принадлежность белому списку. */
export type ResolveResult = { ok: true; real: string } | { ok: false; error: string };

/**
 * Для существующего пути раскрываем символические ссылки и проверяем,
 * что итоговый путь находится в одном из разрешённых корней. Возвращаем
 * канонический путь либо описание ошибки для модели.
 */
export async function resolveWithinRoots(input: string): Promise<ResolveResult> {
  const n = normalizeInputPath(input);
  if (!n.ok) return { ok: false, error: n.error };

  let real: string;
  try {
    real = await fsp.realpath(n.abs);
  } catch {
    return { ok: false, error: 'That path does not exist.' };
  }

  const roots = await getExistingRealRoots();
  if (roots.length === 0) {
    return {
      ok: false,
      error: 'No folders are allowed. Add one in Settings → Security → File access.',
    };
  }
  if (roots.some((r) => isWithin(r, real))) return { ok: true, real };
  return {
    ok: false,
    error:
      'That path is outside the allowed folders. Add its folder in Settings → Security → File access.',
  };
}

/** Результат резолва ЦЕЛИ записи (файл может ещё не существовать — пишем по родителю). */
export type WriteResolveResult =
  | { ok: true; real: string; exists: boolean }
  | { ok: false; error: string };

/**
 * Резолв пути для ЗАПИСИ/УДАЛЕНИЯ. Цель может НЕ существовать (create),
 * поэтому проверяем РОДИТЕЛЬСКУЮ папку: она должна существовать и лежать внутри
 * разрешённого корня (realpath раскрывает симлинки родителя). Возвращаем каноничный путь
 * цели (realParent + basename) и флаг существования. Анти-побег: если цель существует и
 * это СИМЛИНК — отказ (запись сквозь симлинк могла бы уйти за корни); директорию
 * писать/удалять этим путём нельзя.
 */
export async function resolveWriteTarget(input: string): Promise<WriteResolveResult> {
  const n = normalizeInputPath(input);
  if (!n.ok) return { ok: false, error: n.error };
  const abs = n.abs;
  const base = path.basename(abs);
  if (!base || base === '.' || base === '..') return { ok: false, error: 'Invalid file path.' };

  let realParent: string;
  try {
    realParent = await fsp.realpath(path.dirname(abs));
  } catch {
    return { ok: false, error: 'The destination folder does not exist.' };
  }

  const roots = await getExistingRealRoots();
  if (roots.length === 0) {
    return {
      ok: false,
      error: 'No folders are allowed. Add one in Settings → Security → File access.',
    };
  }
  if (!roots.some((r) => isWithin(r, realParent))) {
    return {
      ok: false,
      error:
        'That path is outside the allowed folders. Add its folder in Settings → Security → File access.',
    };
  }

  const real = path.join(realParent, base);

  let exists = false;
  try {
    const lst = await fsp.lstat(real);
    exists = true;
    if (lst.isSymbolicLink()) {
      return { ok: false, error: 'That path is a symbolic link — not supported.' };
    }
    if (lst.isDirectory()) {
      return { ok: false, error: 'That path is a folder, not a file.' };
    }
  } catch {
    exists = false; // цели нет — это нормально для create
  }

  return { ok: true, real, exists };
}

/** Результат резолва назначения move/copy. */
export type DestResolveResult =
  | { ok: true; real: string; exists: boolean }
  | { ok: false; error: string };

/**
 * Резолв НАЗНАЧЕНИЯ для move/copy. Семантика как у `mv`/`cp`:
 *  - dest — существующая директория → кладём ВНУТРЬ под именем источника (sourceBase);
 *  - иначе dest — полный путь назначения (новое имя), его родитель должен существовать.
 * Оба варианта проверяются на принадлежность белому списку (realpath, анти-побег через
 * симлинки). Возвращает каноничный путь назначения и флаг существования (вызывающий сам
 * решает не перезатирать занятое).
 */
export async function resolveCopyMoveDest(
  dest: string,
  sourceBase: string,
): Promise<DestResolveResult> {
  const n = normalizeInputPath(dest);
  if (!n.ok) return { ok: false, error: n.error };
  const abs = n.abs;

  // dest — существующая директория? → внутрь неё под именем источника.
  let destIsDir = false;
  try {
    destIsDir = (await fsp.stat(abs)).isDirectory();
  } catch {
    // не существует / недоступен — ниже трактуем как полный путь назначения
  }
  if (destIsDir) {
    const realDir = await fsp.realpath(abs);
    const roots = await getExistingRealRoots();
    if (roots.length === 0) {
      return {
        ok: false,
        error: 'No folders are allowed. Add one in Settings → Security → File access.',
      };
    }
    if (!roots.some((r) => isWithin(r, realDir))) {
      return {
        ok: false,
        error:
          'The destination is outside the allowed folders. Add its folder in Settings → Security → File access.',
      };
    }
    const real = path.join(realDir, sourceBase);
    let exists = false;
    try {
      await fsp.lstat(real);
      exists = true;
    } catch {
      exists = false;
    }
    return { ok: true, real, exists };
  }

  // Иначе — полный путь назначения (новое имя): тот же контракт, что у записи файла
  // (родитель существует и внутри корня; существующий симлинк/директория — отказ).
  return resolveWriteTarget(abs);
}
