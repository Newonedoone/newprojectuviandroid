// ============================================
// Запуск локальных MCP-серверов через встроенный Node Electron
// ============================================
// Главная идея: НЕ полагаемся на системный Node/`npx`/PATH (в собранном
// .app из Finder PATH минимальный → spawn ENOENT). Вместо этого запускаем entry.js сервера
// САМИМ Electron, переключённым в режим чистого Node через ELECTRON_RUN_AS_NODE=1. Так Node
// всегда есть (это наш же бинарь, `process.execPath`), кроссплатформенно, без отдельного рантайма.
//
// Встроенные пакеты берём из resources/mcp-stdio/node_modules/<pkg>.
// Пользовательские пакеты и загружаемые пресеты устанавливаются при подключении
// в workspace/mcp-stdio/<pkg>/node_modules/<pkg>.
//   - CUSTOM из ЛОКАЛЬНОГО ТАРБОЛА `npm pack` → workspace/mcp-stdio/<pkg>__local/…
//     (тот же arborist, file:-спек; переустановка по штампу mtime+size файла)
// Здесь — резолв пути пакета → entry.js → команда спавна + установка (ensureInstalled).

import { app } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { getBundledResourcesDir, getMcpStdioDir } from '../paths';
import { hasAnimationPack } from './animation-packs';
import type { McpConnectionTarget } from './config';

/** Готовая команда спавна stdio-сервера (для Experimental_StdioMCPTransport). */
export interface StdioSpawn {
  command: string;
  args: string[];
  env: Record<string, string>;
  /**
   * Рабочая директория дочернего процесса. Задаём ЯВНО (writable, в workspace) — иначе сервер
   * наследует cwd родителя: в `npm run dev` это корень проекта (сервер сорил бы артефактами туда,
   * напр. Playwright `.playwright-mcp/`), а у собранного .app из Finder cwd обычно `/` (не writable).
   * Некоторые серверы сохраняют токены и служебные файлы относительно cwd.
   */
  cwd: string;
}

/** Имя npm-пакета → безопасный сегмент пути. */
function sanitizePkg(pkg: string): string {
  return pkg.replace(/[^a-zA-Z0-9_.@-]/g, '_');
}

/**
 * Ключ каталога пакета в `workspace/mcp-stdio` (install-dir у custom/remote-пресета + writable cwd
 * у всех): sanitized-имя пакета; у локального тарбола — суффикс `__local`, чтобы npm- и
 * tarball-установка ОДНОГО имени не делили кеш (целевой сценарий разработчика — сравнить
 * опубликованную версию с локальной). Тем же ключом manager строит GC keep-list (gcStdioInstalls).
 */
export function stdioCacheKey(pkg: string, localTarball: boolean): string {
  return sanitizePkg(pkg) + (localTarball ? '__local' : '');
}

/** Проверяем только встроенные пресеты. У пользовательского пакета может быть такое же имя. */
export function isPresetAvailable(id?: string): boolean {
  if (id !== 'uvi-motions' && id !== 'uvi-dances') return true;
  return hasAnimationPack(getBundledResourcesDir(), id, app.isPackaged);
}

/**
 * Корень установки: bundled-пресет → бандл `resources/mcp-stdio`; custom и
 * remote-пресет → кеш в `workspace/mcp-stdio/<stdioCacheKey>`. Кешируем по ИМЕНИ ПАКЕТА (а не по
 * id коннектора): Test (id `__test__`) и Connect (uuid) одного пакета делят одну установку — нет
 * повторного reify и мусорных папок. Путь без версии в имени: сверку версии и апдейт держит
 * `ensureInstalled` (version-aware по пину пресета), GC/cwd остаются keyed по имени.
 */
function packageRoot(target: McpConnectionTarget): string {
  return target.bundled
    ? join(getBundledResourcesDir(), 'mcp-stdio')
    : join(getMcpStdioDir(), stdioCacheKey(target.package ?? '', !!target.packageTarball));
}

/** Папка самого пакета внутри node_modules корня установки. */
function packageDir(root: string, pkg: string): string {
  return join(root, 'node_modules', pkg);
}

/**
 * Каталог УСТАНОВКИ пакета stdio-сервера — граница валидации путей VRMA-маркеров
 * (см. agent/tools/mcp-vrma.ts): анимационный пак может просить проиграть
 * только файлы внутри собственной папки. null — не stdio или пакета нет.
 */
export function resolveStdioPackageDir(target: McpConnectionTarget): string | null {
  if (target.transport !== 'stdio' || !target.package) return null;
  return packageDir(packageRoot(target), target.package);
}

/**
 * Резолв entry.js пакета из его package.json: `bin` (строка или первое значение объекта —
 * у MCP-серверов обычно есть исполняемый bin) → иначе `main` → иначе `index.js`. Возвращает
 * абсолютный путь. Бросает, если пакета нет на диске (для custom это означает «ещё не
 * установлен» — предваряется ensureInstalled).
 */
export function resolveEntry(pkgDir: string, pkg: string): string {
  const pjPath = join(pkgDir, 'package.json');
  if (!existsSync(pjPath)) {
    throw new Error(`stdio MCP package "${pkg}" is not installed at ${pkgDir}`);
  }
  const pj = JSON.parse(readFileSync(pjPath, 'utf8')) as {
    bin?: string | Record<string, string>;
    main?: string;
  };
  let rel: string | undefined;
  if (typeof pj.bin === 'string') rel = pj.bin;
  else if (pj.bin && typeof pj.bin === 'object') rel = Object.values(pj.bin)[0];
  rel = rel ?? pj.main ?? 'index.js';
  return join(pkgDir, rel);
}

/**
 * Унаследовать окружение родителя (PATH/HOME и пр. нужны некоторым серверам), отбросив
 * undefined-значения (process.env допускает их, а транспорту нужен Record<string,string>).
 */
function baseEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * Поставить npm-пакет сервера (+ транзитивные зависимости) в `dir` через @npmcli/arborist.
 * `spec` — имя[@версия] из реестра ИЛИ `file:<путь>` локального тарбола.
 * `ignoreScripts: true` — НЕ выполняем install-скрипты пакета (безопасность + не нужен спавн node в
 * собранном .app) ⇒ только pure-JS серверы (native-аддоны вне v1). arborist грузим лениво (тяжёлый) —
 * лишь при установке, чтобы не утяжелять старт у тех, у кого лениво-качаемых серверов нет. reify с
 * `add:[spec]` и ставит с нуля, и ОБНОВЛЯЕТ уже стоящий пакет (перерешает дерево; для file:-тарбола
 * перекладывает содержимое даже при неизменной версии — проверено).
 */
async function reify(spec: string, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const { default: Arborist } = await import('@npmcli/arborist');
  const arb = new Arborist({ path: dir, ignoreScripts: true });
  await arb.reify({ add: [spec] });
}

/**
 * Прочитать имя/версию пакета из локального тарбола `npm pack` БЕЗ установки. Имя нужно
 * границе IPC заранее (выбор файла в модалке + сохранение черновика): по нему ключуется кеш,
 * резолвится entry.js и строится GC keep-list. pacote — манифест-движок самого npm (прямая
 * зависимость arborist, дереву зависимостей ничего не добавляет); грузим лениво, как arborist.
 */
export async function readTarballManifest(
  tarballPath: string,
): Promise<{ name: string; version: string }> {
  const { default: pacote } = await import('pacote');
  try {
    const m = await pacote.manifest(`file:${tarballPath}`);
    if (!m.name) throw new Error('package.json has no "name"');
    return { name: m.name, version: m.version ?? '' };
  } catch (e) {
    throw new Error(
      `Not an npm package tarball (create one with "npm pack"): ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Имя файла-штампа установленного локального тарбола (в корне install-dir, рядом с node_modules). */
const TARBALL_STAMP = '.tarball-stamp.json';

/** Штамп: отпечаток файла тарбола на момент reify. */
interface TarballStamp {
  path: string;
  mtimeMs: number;
  size: number;
}

/**
 * Установка/обновление из ЛОКАЛЬНОГО тарбола `npm pack` (custom). Пином версии тут
 * управлять нельзя — разработчик пересобирает тарбол, НЕ меняя версию, поэтому признак «надо
 * переустановить» — отпечаток файла (mtime+size), сохранённый штампом в install-dir. Поведение:
 *  - файла нет, пакет установлен → работаем на установленном (fail-soft, симметрично офлайн-апдейту
 *    remote-пресета: источник недоступен ≠ ломать рабочий сервер);
 *  - файла нет, пакета нет → понятная ошибка (уйдёт в статус коннектора);
 *  - reify упал при ПЕРЕустановке → пробрасываем (в отличие от remote-пресета: там пин двигает
 *    релиз приложения без участия пользователя, здесь тарбол заменил сам разработчик — молча
 *    остаться на старом коде значит «мои правки не применяются»).
 */
async function ensureInstalledFromTarball(
  pkg: string,
  tarball: string,
  dir: string,
): Promise<void> {
  const pkgPjPath = join(dir, 'node_modules', pkg, 'package.json');
  const installed = existsSync(pkgPjPath);
  let stat: { mtimeMs: number; size: number };
  try {
    stat = statSync(tarball);
  } catch {
    if (installed) {
      console.warn(
        `[MCP] stdio "${pkg}": local tarball missing (${tarball}) — keeping installed copy`,
      );
      return;
    }
    throw new Error(`Local tarball not found: ${tarball}`);
  }
  const stampPath = join(dir, TARBALL_STAMP);
  if (installed) {
    try {
      const s = JSON.parse(readFileSync(stampPath, 'utf8')) as TarballStamp;
      if (s.path === tarball && s.mtimeMs === stat.mtimeMs && s.size === stat.size) return;
    } catch {
      // штампа нет / битый → считаем «тарбол изменился», переустановим
    }
    console.log(`[MCP] stdio "${pkg}": local tarball changed — reinstalling`);
  }
  await reify(`file:${tarball}`, dir);
  if (!existsSync(pkgPjPath)) {
    // Разработчик переименовал пакет в тарболе ПОСЛЕ выбора файла: установка легла под новым
    // именем, а резолв entry/кеша идёт по сохранённому — просим перевыбрать файл (граница IPC
    // перечитает манифест и обновит имя).
    throw new Error(
      `The tarball package name no longer matches "${pkg}" — re-select the .tgz file in the connector settings`,
    );
  }
  await writeFile(
    stampPath,
    JSON.stringify({
      path: tarball,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    } satisfies TarballStamp),
    'utf8',
  );
}

/**
 * Обеспечить установку пакета НУЖНОЙ версии в `dir` (custom + remote-пресет; bundled сюда не заходит):
 *  - не стоит вовсе → ставим (первый Connect, нужна сеть);
 *  - стоит, пина версии НЕТ (custom без версии) → переиспользуем как есть — у custom install-once,
 *    авто-апдейта нет (осознанно: чужой сервер не форсим, обновление = удалить+добавить заново);
 *  - стоит, версия СОВПАДАЕТ с пином → переиспользуем;
 *  - стоит, версия РАЗОШЛАСЬ с пином (в новом релизе приложения подняли/откатили remote-пресет) →
 *    обновляем на месте (`reify` с новым спеком). **Fail-soft:** рабочую установку заранее НЕ сносим —
 *    если reify упадёт (офлайн/пакет пропал из реестра), сервер остаётся на прежней версии и обновится
 *    при следующем Connect с сетью (status не роняем в error из-за неудачного апдейта). Пин —
 *    ТОЧНАЯ версия (PresetCatalogEntry.packageVersion), поэтому сверка строгим равенством (без semver-
 *    диапазонов — диапазон «уже удовлетворяет» никогда бы не обновился).
 */
async function ensureInstalled(
  pkg: string,
  version: string | undefined,
  dir: string,
  tarball?: string,
): Promise<void> {
  // Локальный тарбол — своя ветка: вместо version-aware сверки — штамп файла.
  if (tarball) return ensureInstalledFromTarball(pkg, tarball, dir);
  const pkgPjPath = join(dir, 'node_modules', pkg, 'package.json');
  if (!existsSync(pkgPjPath)) {
    await reify(version ? `${pkg}@${version}` : pkg, dir); // первая установка
    return;
  }
  if (!version) return; // без пина любая установленная версия ок (custom install-once)
  let installed: string | undefined;
  try {
    installed = (JSON.parse(readFileSync(pkgPjPath, 'utf8')) as { version?: string }).version;
  } catch {
    installed = undefined; // битый package.json → считаем «не та версия», переустановим
  }
  if (installed === version) return; // нужная (точная) версия уже стоит
  console.log(
    `[MCP] stdio "${pkg}": pinned ${version}, installed ${installed ?? 'unknown'} — updating`,
  );
  try {
    await reify(`${pkg}@${version}`, dir);
  } catch (e) {
    console.warn(
      `[MCP] stdio "${pkg}": update to ${version} failed (offline?) — keeping installed ${installed ?? 'previous'}:`,
      e,
    );
  }
}

/**
 * GC кеша custom stdio-серверов: удалить из `workspace/mcp-stdio/` папки, на которые НЕ ссылается
 * ни один настроенный коннектор. `keepKeys` — ГОТОВЫЕ ключи каталогов (`stdioCacheKey`: sanitized-
 * имя пакета, у локального тарбола — суффикс `__local`; считает manager). Чистит осиротевшее после
 * удаления коннектора, Test-без-Connect и ручных правок mcp.json. Зовётся на старте (initMcp),
 * когда ещё ничего не запущено — безопасно. Ошибки изолируем (не валим старт).
 */
export async function gcStdioInstalls(keepKeys: string[]): Promise<void> {
  const root = getMcpStdioDir();
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return; // папки ещё нет — нечего чистить
  }
  const keep = new Set(keepKeys);
  for (const name of entries) {
    if (keep.has(name)) continue;
    try {
      await rm(join(root, name), { recursive: true, force: true });
      console.log(`[MCP] GC: removed orphaned stdio package cache "${name}"`);
    } catch (e) {
      console.warn(`[MCP] GC: failed to remove "${name}":`, e);
    }
  }
}

/**
 * Построить команду запуска stdio-сервера. Пресет — из бандла; custom — из workspace, при
 * необходимости предварительно установив пакет (ensureInstalled). ELECTRON_RUN_AS_NODE=1 ставим
 * ПОСЛЕДНИМ — пользовательский env его не перебьёт.
 */
export async function resolveStdioSpawn(target: McpConnectionTarget): Promise<StdioSpawn> {
  if (!target.package) throw new Error('stdio connector requires an npm package');
  if (target.bundled && !isPresetAvailable(target.package)) {
    throw new Error(`Animation pack "${target.package}" is not available`);
  }
  const root = packageRoot(target);
  if (!target.bundled) {
    await ensureInstalled(target.package, target.packageVersion, root, target.packageTarball);
  }
  const entry = resolveEntry(packageDir(root, target.package), target.package);
  // cwd — writable per-package каталог в workspace (НЕ корень проекта/`/`). У custom это и есть
  // install-dir (там node_modules; артефакты лягут рядом и уедут с ним при GC). У пресета пакет
  // в resources (read-only в .app) — пишем в отдельный workspace-каталог того же имени (создаём).
  // Каталог под GC-надзором (manager.gcStdioInstalls keep-list включает и пресеты).
  const cwd = join(getMcpStdioDir(), stdioCacheKey(target.package, !!target.packageTarball));
  await mkdir(cwd, { recursive: true });
  // spawnFiles: материализовать файлы пресета в cwd пакета — shim-обходы багов
  // сервера БЕЗ форка (наш .mjs рядом с пакетом, подключается nodeArgs `--import ./<имя>`;
  // относительный специфаер Node резолвит от cwd). Перезапись идемпотентна — переустановка
  // пакета (version-aware ensureInstalled) файлы не теряет. Имена — из курируемого каталога
  // (не пользовательский ввод).
  for (const [name, content] of Object.entries(target.spawnFiles ?? {})) {
    await writeFile(join(cwd, name), content, 'utf8');
  }
  const env: Record<string, string> = { ...baseEnv(), ...(target.env ?? {}) };
  // credentialsFile: синтез creds-файла из простых env-полей (Client ID/Secret) для
  // серверов, принимающих креды только файлом (Gmail/Calendar). Источники серверу не передаём в
  // любом случае (синтетические UI-поля); файл пишем только при ПОЛНОМ наборе значений, и тогда
  // его путь перекрывает введённый вручную pathEnv (явные Client ID/Secret главнее). Частично
  // заполнено ⇒ pathEnv работает по-старому (совместимость с конфигами «путь к файлу»).
  const cf = target.credentialsFile;
  if (cf) {
    const values: Record<string, string> = {};
    for (const key of cf.sourceKeys) {
      values[key] = (env[key] ?? '').trim();
      delete env[key];
    }
    if (cf.sourceKeys.every((key) => values[key])) {
      const file = join(cwd, cf.fileName);
      await writeFile(file, cf.content(values), 'utf8');
      env[cf.pathEnv] = file;
      console.log(`[MCP] "${target.id}" credentials file synthesized from env → ${cf.fileName}`);
    }
  }
  return {
    command: process.execPath,
    // nodeArgs — флаги Node ПЕРЕД entry (`--import` и т.п.); args — аргументы скрипту ПОСЛЕ.
    args: [...(target.nodeArgs ?? []), entry, ...(target.args ?? [])],
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    cwd,
  };
}
