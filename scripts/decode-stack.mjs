// ============================================
// Расшифровка стеков собранного приложения
// ============================================
// Прод-сборка минифицирована: в стеках файл-лога (workspace/logs) координаты
// вида …/out/main/index.js:1:734512. Скрипт находит такие кадры и подставляет исходный файл, строку
// и колонку по картам сборки из тега релиза. Остальные строки печатает как есть.
//
// Использование:
//   node scripts/decode-stack.mjs out [файл]        # после npm run build
//   node scripts/decode-stack.mjs <папка> [файл]    # любая папка с раскладкой как в out/
// Без файла читает stdin. Пример для macOS — pbpaste | node scripts/decode-stack.mjs out
//
// Версию сборки видно в строке запуска лога. Расшифровка без новых зависимостей — SourceMap из
// node:module (Node ≥ 20.4). Ошибки renderer с приписанным «(…/index-<hash>.js:1)» без колонки не
// расшифровываются — только стек в тексте самого сообщения.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, relative } from 'node:path';
import { SourceMap } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Кадр: путь до out/ (file://…, /Applications/…, C:\…\app.asar\), затем main|preload|renderer/…js:line:col.
const FRAME_RE =
  /(?:file:\/\/)?[^\s()'"]*?[\\/]out[\\/]((?:main|preload|renderer)[\\/][^\s()'":]+?\.js):(\d+):(\d+)/g;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function resolveMapsDir(arg) {
  if (!arg) fail('usage: decode-stack.mjs <out | dir> [log file]');
  const dir = arg === 'out' ? join(ROOT, 'out') : arg;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    fail(`missing map directory "${dir}". Run npm run build at the matching release tag.`);
  }
  return dir;
}

const mapsDir = resolveMapsDir(process.argv[2]);
const input = readFileSync(process.argv[3] ?? 0, 'utf-8');
const cache = new Map();

function loadMap(bundle) {
  if (!cache.has(bundle)) {
    const file = join(mapsDir, `${bundle}.map`);
    cache.set(
      bundle,
      existsSync(file) ? new SourceMap(JSON.parse(readFileSync(file, 'utf-8'))) : null,
    );
  }
  return cache.get(bundle);
}

// Источники в картах записаны относительно файла карты в out/ (../../src/main/index.ts) —
// приводим к пути от корня репо.
function toRepoPath(bundle, source) {
  if (source.startsWith('file://')) source = fileURLToPath(source);
  if (isAbsolute(source)) return relative(ROOT, source).split('\\').join('/');
  return posix.normalize(posix.join('out', posix.dirname(bundle), source));
}

let decoded = 0;
let missing = 0;
const output = input.replace(FRAME_RE, (frame, rawBundle, line, column) => {
  const bundle = rawBundle.split('\\').join('/');
  const map = loadMap(bundle);
  const origin = map?.findOrigin(Number(line), Number(column));
  if (!origin?.fileName) {
    missing += 1;
    return frame;
  }
  decoded += 1;
  return `${toRepoPath(bundle, origin.fileName)}:${origin.lineNumber}:${origin.columnNumber}`;
});

const shownDir = relative(ROOT, mapsDir);
process.stdout.write(output);
console.error(
  `\n[decode-stack] maps: ${shownDir.startsWith('..') ? mapsDir : shownDir}; decoded ${decoded} frame(s)` +
    (missing ? `, ${missing} not found in maps` : ''),
);
