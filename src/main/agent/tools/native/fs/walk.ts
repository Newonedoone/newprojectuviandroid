// ============================================
// Обход разрешённых папок — общий для search_files и search_in_files
// ============================================
// Общий обход для поиска по именам и содержимому файлов.
//
// Обход — В ШИРИНУ (BFS): пользовательские файлы обычно неглубоко, BFS находит их
// раньше, чем кончится бюджет. КРИТИЧНО: «тяжёлые» папки (node_modules/.git/кэши/
// ~/Library, ещё упакованные приложения .asar/.app) ПРОПУСКАЕМ — иначе один
// такой подкаталог сжигает весь maxEntriesScanned
// (это и был баг: DFS проваливался в node_modules и не доходил до соседних папок).
// Симлинки не раскрываем и за файлы не считаем (isDirectory()/isFile() у симлинка = false):
// анти-побег за корни + защита от циклов.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { AGENT_CONFIG as CFG } from '../../../config';

// Папки, в которые НЕ заходим: взрывают счётчик сканирования, пользовательских
// документов там нет (зависимости/VCS/кэши/сборки/корзина/системные каталоги ОС).
// Сравнение по точному имени в нижнем регистре (folder «Library Books» НЕ попадёт).
// Большинство срабатывает только если в белый список добавлен широкий корень (домашняя
// папка / корень диска) — для дефолтных Desktop/Documents/Downloads это просто страховка.
const SKIP_DIRS = new Set([
  // Кросс-платформенные (зависимости/VCS/кэши/сборки):
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.cache',
  '.npm',
  '.cargo',
  '.rustup',
  '.gradle',
  '.m2',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.trash',
  '.trashes',
  // macOS:
  'library', // ~/Library — огромная, не пользовательские документы
  // Windows (системные/служебные каталоги — много файлов, не документы пользователя):
  'appdata', // ~/AppData (Local/Roaming/LocalLow) — кэши и данные приложений
  'application data', // легаси-алиас AppData
  'programdata',
  'program files',
  'program files (x86)',
  'windows',
  '$recycle.bin', // корзина
  '$winreagent',
  'system volume information',
  'recovery',
]);

// Упакованные приложения — внутрь тоже НЕ заходим (по окончанию имени, нижний регистр).
// `.asar` — архив Electron-приложения: Electron (и наш процесс) показывает его как папку, и
// обход проваливался внутрь — тысячи файлов чужого кода в выдаче и бюджете, плюс предупреждение
// Node DEP0180 из asar-обёртки самого Electron (сборки uvi/dist и Postman.app на
// рабочем столе). `.asar.unpacked` — распакованная часть рядом с архивом. `.app` — бандл
// приложения macOS (на других ОС такое имя ничего не значит). Сама запись в выдачу попадает
// (search_files найдёт «Postman.app» по имени); явный корень обхода не фильтруется — искать
// внутри бандла можно, указав путь к нему прямо.
const SKIP_DIR_SUFFIXES =
  process.platform === 'darwin' ? ['.asar', '.asar.unpacked', '.app'] : ['.asar', '.asar.unpacked'];

/** Запись, которую видит посетитель обхода. */
export interface WalkEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** Обычный файл (не симлинк, не папка) — только такие можно читать. */
  isFile: boolean;
}

export interface WalkResult {
  scanned: number;
  skippedDirs: number;
  /** Обход остановлен раньше конца: исчерпан бюджет записей или посетитель попросил стоп. */
  truncated: boolean;
}

/**
 * Обойти корни в ширину. `visit` зовётся на КАЖДУЮ запись (файл и папку); вернул false —
 * обход останавливается (truncated). Глубина и бюджет записей — CFG.tools.fs.search.
 * Отмена хода (signal) обрывает обход без truncated.
 */
export async function walkAllowed(
  roots: string[],
  signal: AbortSignal,
  visit: (entry: WalkEntry) => boolean | Promise<boolean>,
): Promise<WalkResult> {
  const cfg = CFG.tools.fs.search;
  let scanned = 0;
  let skippedDirs = 0;
  let truncated = false;

  // BFS по очереди (индекс-указатель вместо shift — без O(n²)). Глубина считается от корня.
  const queue: { dir: string; depth: number }[] = roots.map((d) => ({ dir: d, depth: 0 }));
  let qi = 0;

  walk: while (qi < queue.length) {
    if (signal.aborted) break;
    if (scanned >= cfg.maxEntriesScanned) {
      truncated = true;
      break;
    }
    const node = queue[qi++];

    let dirents: import('node:fs').Dirent[];
    try {
      dirents = await fsp.readdir(node.dir, { withFileTypes: true });
    } catch {
      continue; // нет доступа к подпапке — пропускаем, не валим весь обход
    }

    for (const d of dirents) {
      // Чек бюджета НА КАЖДУЮ запись — чтобы один большой каталог не «проскочил» лимит.
      if (scanned >= cfg.maxEntriesScanned) {
        truncated = true;
        break walk;
      }
      if (signal.aborted) break walk;
      scanned++;
      const isDir = d.isDirectory();
      const full = path.join(node.dir, d.name);
      if (!(await visit({ name: d.name, path: full, isDir, isFile: d.isFile() }))) {
        truncated = true;
        break walk;
      }
      // Вглубь — только настоящие директории, в пределах глубины, не из SKIP_DIRS и не
      // упакованные приложения (SKIP_DIR_SUFFIXES): тяжёлые папки взрывают счётчик и не
      // содержат пользовательских документов.
      if (isDir && node.depth < cfg.maxDepth) {
        const lower = d.name.toLowerCase();
        if (SKIP_DIRS.has(lower) || SKIP_DIR_SUFFIXES.some((s) => lower.endsWith(s))) {
          skippedDirs++;
        } else {
          queue.push({ dir: full, depth: node.depth + 1 });
        }
      }
    }
  }

  return { scanned, skippedDirs, truncated };
}
