import { app } from 'electron';
import { appendFileSync, createWriteStream, mkdirSync, statSync, type WriteStream } from 'node:fs';
import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { format } from 'node:util';
import { getLogsDir } from './paths';

// Продакшн-логирование в файл. Перехватывает
// console.* main-процесса: каждая строка уходит И в настоящий stdout/stderr
// (dev-опыт и редирект из терминала не меняются), И в дневной файл
// `workspace/logs/main-YYYY-MM-DD.log`. Туда же форвардится консоль renderer'а
// (событие `console-message` каждого окна, тег `[renderer]`) и падения процесса
// (uncaughtExceptionMonitor / unhandledRejection). Пишем всегда (и в dev, и в
// проде) — поведение одинаковое, retention ограничивает накопление.
//
// Сами строки логов по конвенции проекта — НА АНГЛИЙСКОМ: файл
// читают пользователи. Комментарии и доки остаются русскими.
//
// Инварианты:
//  - логгер не может уронить приложение: любая ошибка записи → тихое отключение
//    файлового вывода (терминальный вывод продолжает работать);
//  - stderr дочерних stdio MCP-серверов идёт МИМО console (spawn с `inherit`
//    внутри @ai-sdk/mcp) — в файл не попадает, только в stderr процесса.

/**
 * При запуске удаляем дневные файлы старше этого срока.
 */
const RETENTION_DAYS = 30;

/** Страховочный кап на дневной файл — защита от лог-флуда (петля ошибок и т.п.). */
const MAX_DAY_BYTES = 20 * 1024 * 1024;

const LOG_FILE_RE = /^main-(\d{4}-\d{2}-\d{2})\.log$/;

type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

/** Тег уровня в строке файла: console.log пишем как info. */
const LEVEL_TAG: Record<ConsoleLevel, string> = {
  log: 'info',
  info: 'info',
  warn: 'warn',
  error: 'error',
  debug: 'debug',
};

let initialized = false;
let disabled = false;
let stream: WriteStream | null = null;
let streamDay = '';
let filePath = '';
let bytesWritten = 0;
let capped = false;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Локальная дата `YYYY-MM-DD` — имя дневного файла (календарь пользователя). */
function localDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Локальное время `YYYY-MM-DD HH:mm:ss.SSS` — метка строки (консистентно с именем файла). */
function localStamp(d: Date): string {
  return `${localDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Открыть (пере)стрим на дневной файл. Сбой — тихое отключение файлового вывода. */
function ensureStream(day: string): void {
  try {
    stream?.end();
    streamDay = day;
    filePath = join(getLogsDir(), `main-${day}.log`);
    // Дозапись после рестарта: кап считаем от фактического размера файла,
    // чтобы цикл «краш → рестарт» не обнулял защиту каждые несколько секунд.
    try {
      bytesWritten = statSync(filePath).size;
    } catch {
      bytesWritten = 0;
    }
    capped = bytesWritten > MAX_DAY_BYTES;
    stream = createWriteStream(filePath, { flags: 'a' });
    stream.on('error', () => {
      disabled = true;
      stream = null;
    });
  } catch {
    disabled = true;
    stream = null;
  }
}

/** Записать строку в дневной файл (с ротацией по смене даты и капом размера). */
function writeLine(tag: string, text: string): void {
  if (disabled) return;
  const now = new Date();
  const day = localDay(now);
  if (day !== streamDay) ensureStream(day);
  if (!stream || capped) return;
  const line = `${localStamp(now)} [${tag}] ${text}\n`;
  bytesWritten += Buffer.byteLength(line);
  if (bytesWritten > MAX_DAY_BYTES) {
    capped = true;
    stream.write(
      `${localStamp(now)} [warn] [logger] daily size cap reached (${Math.round(MAX_DAY_BYTES / 1024 / 1024)} MB) — file logging suspended until tomorrow\n`,
    );
    return;
  }
  stream.write(line);
}

/** Перехват console.* main-процесса: оригинальный вывод сохраняется, копия — в файл. */
function patchConsole(): void {
  for (const level of Object.keys(LEVEL_TAG) as ConsoleLevel[]) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      try {
        writeLine(LEVEL_TAG[level], format(...args));
      } catch {
        // Логгер не должен уронить приложение — молча пропускаем строку.
      }
    };
  }
}

/** Падения процесса — главная ценность прод-лога: без него они не сохраняются нигде. */
function installProcessHandlers(): void {
  // Monitor НЕ меняет дефолтное поведение краша (приложение всё так же падает) —
  // только даёт запись. Синхронная запись: процесс умирает, стрим может не слиться.
  process.on('uncaughtExceptionMonitor', (err, origin) => {
    try {
      if (disabled || !filePath) return;
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      appendFileSync(
        filePath,
        `${localStamp(new Date())} [error] [process] ${origin}: ${detail}\n`,
      );
    } catch {
      // Ничего: падаем как падали.
    }
  });
  // Слушатель гасит дефолтный warning Node — переэмитим через console.error,
  // чтобы строка ушла и в терминал, и в файл (через перехват выше).
  process.on('unhandledRejection', (reason) => {
    console.error('[process] Unhandled promise rejection:', reason);
  });
}

/**
 * Консоль renderer'а — в тот же файл с тегом `[renderer]`, без правок renderer:
 * main подписывается на `console-message` каждого окна. В терминал НЕ эхоим
 * (в dev renderer и так виден в DevTools). Для ошибок дописываем источник.
 */
function installRendererForwarding(): void {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return;
    contents.on('console-message', (details) => {
      try {
        const tag = details.level === 'warning' ? 'warn' : details.level;
        const source =
          details.level === 'error' && details.sourceId
            ? ` (${details.sourceId}:${details.lineNumber})`
            : '';
        writeLine(tag, `[renderer] ${details.message}${source}`);
      } catch {
        // Логгер не должен уронить приложение.
      }
    });
  });
}

/** Удалить дневные файлы старше RETENTION_DAYS. Fire-and-forget, сбои глотаем. */
function cleanupOldLogs(): void {
  const cutoff = localDay(new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000));
  void readdir(getLogsDir())
    .then((names) =>
      Promise.all(
        names.map((name) => {
          const match = LOG_FILE_RE.exec(name);
          if (!match || match[1] >= cutoff) return undefined;
          return unlink(join(getLogsDir(), name)).catch(() => undefined);
        }),
      ),
    )
    .catch(() => undefined);
}

/**
 * Включить файловое логирование. Зовётся первым делом в `src/main/index.ts` —
 * до whenReady и любой инициализации, чтобы ранние логи и падения попали в файл.
 * `app.getPath('userData')` доступен до ready — путь резолвится сразу.
 */
export function initFileLogging(): void {
  if (initialized) return;
  initialized = true;
  try {
    mkdirSync(getLogsDir(), { recursive: true });
  } catch {
    // Некуда писать — работаем как раньше, только терминал.
    disabled = true;
    return;
  }
  patchConsole();
  installProcessHandlers();
  installRendererForwarding();
  // На выходе слить буфер стрима; поздние строки (после will-quit) — только в терминал.
  app.on('will-quit', () => {
    disabled = true;
    stream?.end();
    stream = null;
  });
  cleanupOldLogs();
  // Маркер старта — граница запусков при разборе файла постфактум.
  console.log(
    `[logger] session start — v${app.getVersion()}, ${process.platform}/${process.arch}, Electron ${process.versions.electron}`,
  );
}
