// ============================================
// Каталог скиллов (стандарт Agent Skills)
// ============================================
// Владелец скиллов агента в workspace/skills/ (по образцу avatars/): один скилл =
// папка `<id>/` с обязательным SKILL.md (frontmatter name+description) и
// опциональными scripts/references/assets. Инварианты:
//   - id скилла = имя папки = frontmatter `name` (требование спеки agentskills.io);
//   - человекочитаемое название — frontmatter `metadata.displayName`;
//   - scripts/ НИКОГДА не исполняются —
//     храним как есть, UI показывает бейдж, load_skill их не читает;
//   - включённость — мапа `skillsEnabled` в настройках ПРОФИЛЯ: нет
//     записи = выключен; добавленный скилл включается в профиле, где его добавили.
// Живёт в main: это fs-доступ. Renderer работает с каталогом только через IPC
// (домен `skills:`). Включённые скиллы попадают в системный промпт (Discovery)
// и читаются тулом load_skill (Activation) — см. agent/config.ts и
// agent/tools/native/load-skill.ts.

import {
  mkdir,
  readFile,
  writeFile,
  readdir,
  rm,
  rename,
  cp,
  access,
  stat,
} from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import AdmZip from 'adm-zip';
import { getSkillsDir, getBundledResourcesDir } from '../paths';
import { store } from '../store';
import { clearFlagInOtherProfiles, flagUsageInOtherProfiles } from '../profiles/usage';
import {
  isValidSkillName,
  parseSkillMd,
  validateFrontmatter,
  serializeSkillMd,
  slugifyName,
  SKILL_DESCRIPTION_MAX,
} from './frontmatter';
import { fetchSkillsManifest, fetchSkillArchive, resolveSkillAssetUrl } from './marketplace';

// --- Лимиты импорта/чтения (защита от bomb-архивов и раздувания контекста) ---
/** Максимальный размер загружаемого zip-архива скилла. */
export const MAX_SKILL_ARCHIVE_BYTES = 30 * 1024 ** 2;
/** Максимальный размер одиночного SKILL.md при загрузке. */
export const MAX_SKILL_MD_BYTES = 1024 ** 2;
/** Максимальный суммарный размер распакованного архива. */
const MAX_UNPACKED_BYTES = 100 * 1024 ** 2;
/** Максимальное число записей в архиве. */
const MAX_ARCHIVE_ENTRIES = 500;
/** Кап чтения файла скилла тулом load_skill (байт). */
const TOOL_FILE_READ_CAP = 256 * 1024;
/** Белый список расширений для load_skill(file) — только текстовые справочные форматы. */
const TOOL_FILE_EXTENSIONS = ['.md', '.txt', '.json', '.yaml', '.yml', '.csv', '.xml', '.html'];

/** Саммари скилла для списка в renderer и Discovery-блока промпта. */
export interface SkillSummary {
  /** id = имя папки = frontmatter name (слаг по спеке). */
  id: string;
  name: string;
  /** Человекочитаемое название из metadata.displayName (null — показывать name). */
  displayName: string | null;
  description: string;
  enabled: boolean;
  /** В папке есть scripts/ — храним, но не исполняем (бейдж в UI, приписка в load_skill). */
  hasScripts: boolean;
  /** Дефолтный скилл, поставляемый с приложением (сиден из resources/skills). */
  builtin: boolean;
  /** Другие профили, где скилл включён: пока список не пуст, удалять нельзя. */
  usedInProfiles: string[];
}

/** Полный скилл для страницы редактирования: саммари + markdown-тело без frontmatter. */
export interface SkillDetails {
  summary: SkillSummary;
  body: string;
}

/** Полезная нагрузка загрузки скилла пользователем (модалка Upload skill). */
export interface ImportSkillPayload {
  /** `zip` — архив папки скилла; `md` — одиночный SKILL.md. */
  kind: 'zip' | 'md';
  bytes: Uint8Array;
  /** Название из модалки: переопределяет metadata.displayName (и даёт слаг, если frontmatter невалиден). */
  name?: string | null;
  /** Описание из модалки: переопределяет frontmatter description. */
  description?: string | null;
}

// Стабильные ID нужны для однократной установки из resources/skills/.
// По ним определяем признак builtin без дополнительных файлов в каталоге
// навыка. При создании профиля с нуля defaultProfileSettings включает
// только перечисленные здесь навыки.
export const DEFAULT_SKILL_IDS = ['first-meeting'];

function skillDir(id: string): string {
  return join(getSkillsDir(), id);
}

function skillMdPath(id: string): string {
  return join(skillDir(id), 'SKILL.md');
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

// ============================================
// Сид дефолтных скиллов (калька seedDefaultAvatars)
// ============================================

// Промис сида: чтения каталога ждут его, чтобы на первом запуске renderer не
// увидел полупустую папку.
let seedPromise: Promise<void> | null = null;

function ensureSeeded(): Promise<void> {
  return seedPromise ?? Promise.resolve();
}

/**
 * Сид дефолтных скиллов в workspace/skills при первом запуске. Идемпотентен:
 * после первого прогона ставит флаг skillsSeeded и больше не сидит — удалённый
 * пользователем дефолт не возвращается. Заодно прибирает `.tmp-*` от прерванных
 * импортов. Зовётся один раз на старте приложения (fire-and-forget).
 */
export function seedDefaultSkills(): Promise<void> {
  // Ошибку сида гасим внутри: ensureSeeded не должен «застрять» на reject'е.
  if (!seedPromise) {
    seedPromise = runSeed().catch((e) => {
      console.error('[skills] runSeed failed:', e);
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  await mkdir(getSkillsDir(), { recursive: true });
  await cleanupTempDirs();
  if (store.get('skillsSeeded')) return;

  const resourcesDir = join(getBundledResourcesDir(), 'skills');
  for (const id of DEFAULT_SKILL_IDS) {
    const src = join(resourcesDir, id);
    if (!(await isDirectory(src))) {
      console.warn('[skills] default skill missing from resources:', src);
      continue;
    }
    const target = skillDir(id);
    if (!(await fileExists(target))) {
      await cp(src, target, { recursive: true });
    }
  }
  store.set('skillsSeeded', true);
}

/** GC залежавшихся `.tmp-*` (импорт, прерванный крашем/выходом до rename). */
async function cleanupTempDirs(): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(getSkillsDir());
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((name) => name.startsWith('.tmp-'))
      .map((name) => rm(join(getSkillsDir(), name), { recursive: true, force: true })),
  );
}

// ============================================
// Чтение каталога
// ============================================

function enabledFromMap(map: Record<string, boolean>, id: string): boolean {
  return map[id] === true;
}

/**
 * Прочитать саммари одного скилла по имени папки. null — папка не является
 * валидным скиллом (нет/битый SKILL.md, name ≠ имени папки): пропускаем с
 * warn'ом, список не падает.
 */
async function readSummary(
  id: string,
  enabledMap: Record<string, boolean>,
  usage: Map<string, string[]> = new Map(),
): Promise<SkillSummary | null> {
  let raw: string;
  try {
    raw = await readFile(skillMdPath(id), 'utf8');
  } catch {
    console.warn('[skills] folder without SKILL.md skipped:', id);
    return null;
  }
  const parsed = parseSkillMd(raw);
  if (!parsed) {
    console.warn('[skills] SKILL.md without valid frontmatter skipped:', id);
    return null;
  }
  const check = validateFrontmatter(parsed.data);
  if (!check.ok) {
    console.warn('[skills] invalid frontmatter skipped:', id, '—', check.error);
    return null;
  }
  if (check.value.name !== id) {
    console.warn(
      `[skills] skill skipped: frontmatter name "${check.value.name}" does not match folder "${id}"`,
    );
    return null;
  }
  return {
    id,
    name: check.value.name,
    displayName: check.value.displayName,
    description: check.value.description,
    enabled: enabledFromMap(enabledMap, id),
    hasScripts: await isDirectory(join(skillDir(id), 'scripts')),
    builtin: DEFAULT_SKILL_IDS.includes(id),
    usedInProfiles: usage.get(id) ?? [],
  };
}

/**
 * Список скиллов: дефолтные сверху, дальше по алфавиту (displayName ?? name).
 * Невалидные папки пропускаются с console.warn, скрытые (`.`-префикс) и
 * `__MACOSX` игнорируются.
 */
export async function listSkills(): Promise<SkillSummary[]> {
  await ensureSeeded();
  let entries: Dirent[];
  try {
    entries = await readdir(getSkillsDir(), { withFileTypes: true });
  } catch {
    return []; // папки ещё нет — скиллов нет
  }
  const enabledMap = store.get('skillsEnabled') ?? {};
  const usage = flagUsageInOtherProfiles('skillsEnabled');
  const summaries = await Promise.all(
    entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX')
      .map((e) => readSummary(e.name, enabledMap, usage)),
  );
  return summaries
    .filter((s): s is SkillSummary => s !== null)
    .sort((a, b) => {
      if (a.builtin !== b.builtin) return a.builtin ? -1 : 1;
      return (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name);
    });
}

/** Полный скилл для страницы редактирования (или null, если его нет/битый). */
export async function getSkill(id: string): Promise<SkillDetails | null> {
  await ensureSeeded();
  if (!isValidSkillName(id)) return null;
  const enabledMap = store.get('skillsEnabled') ?? {};
  const summary = await readSummary(id, enabledMap, flagUsageInOtherProfiles('skillsEnabled'));
  if (!summary) return null;
  const parsed = parseSkillMd(await readFile(skillMdPath(id), 'utf8'));
  return { summary, body: parsed?.body ?? '' };
}

// ============================================
// Мутации (create/update/delete/enable)
// ============================================

/** Проверка полей Название/Описание с английскими ошибками (уходят в UI). */
function requireDescription(description: string): string {
  const trimmed = description.trim();
  if (!trimmed) throw new Error('Description is required');
  if (trimmed.length > SKILL_DESCRIPTION_MAX) {
    throw new Error(`Description is too long (max ${SKILL_DESCRIPTION_MAX} characters)`);
  }
  return trimmed;
}

/** Создать скилл из редактора. Возвращает id новой папки. */
export async function createSkill(input: {
  name: string;
  description: string;
  body: string;
}): Promise<string> {
  await ensureSeeded();
  const displayName = input.name.trim();
  if (!displayName) throw new Error('Name is required');
  const id = slugifyName(displayName);
  if (!id) throw new Error('Name must contain letters or digits');
  const description = requireDescription(input.description);
  if (await fileExists(skillDir(id))) throw new Error(`Skill "${id}" already exists`);

  const data: Record<string, unknown> = {
    name: id,
    description,
    metadata: { displayName },
  };
  await mkdir(skillDir(id), { recursive: true });
  await writeFile(skillMdPath(id), serializeSkillMd(data, input.body), 'utf8');
  writeEnabled(id, true); // новое включается в профиле, где его добавили
  return id;
}

/**
 * Обновить скилл из редактора: displayName/description/body. Папка и frontmatter
 * `name` не меняются (id стабилен); неизвестные поля frontmatter сохраняются.
 */
export async function updateSkill(
  id: string,
  input: { displayName: string; description: string; body: string },
): Promise<void> {
  await ensureSeeded();
  if (!isValidSkillName(id) || !(await fileExists(skillMdPath(id)))) {
    throw new Error(`Skill "${id}" not found`);
  }
  const displayName = input.displayName.trim();
  if (!displayName) throw new Error('Name is required');
  const description = requireDescription(input.description);

  // Перечитываем текущий frontmatter, чтобы не потерять license/compatibility и
  // прочие поля. Если файл испорчен снаружи — пересобираем минимальный frontmatter.
  const parsed = parseSkillMd(await readFile(skillMdPath(id), 'utf8'));
  const data: Record<string, unknown> = parsed ? { ...parsed.data } : {};
  const metadata =
    data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
      ? { ...(data.metadata as Record<string, unknown>) }
      : {};
  metadata.displayName = displayName;
  data.name = id;
  data.description = description;
  data.metadata = metadata;
  await writeFile(skillMdPath(id), serializeSkillMd(data, input.body), 'utf8');
}

/**
 * Удалить скилл (всю папку) и вычистить его запись из skillsEnabled всех профилей.
 * Скилл, включённый в другом профиле, не удаляем: UI показывает, где он
 * включён, и предлагает «Выключить в этих профилях»; здесь — страховка границы.
 */
export async function deleteSkill(id: string): Promise<void> {
  await ensureSeeded();
  if (!isValidSkillName(id)) throw new Error('Invalid skill id');
  const usedIn = flagUsageInOtherProfiles('skillsEnabled').get(id);
  if (usedIn) throw new Error(`The skill is enabled in other profiles: ${usedIn.join(', ')}`);
  // Пояс и подтяжки: слаг-валидация выше уже исключает `..`/сепараторы, но путь
  // всё равно сверяем — удаление рекурсивное, ошибка тут непростительна.
  const dir = resolve(getSkillsDir(), id);
  if (!dir.startsWith(resolve(getSkillsDir()) + sep)) throw new Error('Invalid skill id');
  await rm(dir, { recursive: true, force: true });

  const map = { ...(store.get('skillsEnabled') ?? {}) };
  if (id in map) {
    delete map[id];
    store.set('skillsEnabled', map);
  }
  clearFlagInOtherProfiles('skillsEnabled', id);
}

/** Выключить скилл во всех других профилях (кнопка в модалке удаления). */
export async function disableSkillInOtherProfiles(id: string): Promise<void> {
  await ensureSeeded();
  if (!isValidSkillName(id)) throw new Error('Invalid skill id');
  clearFlagInOtherProfiles('skillsEnabled', id);
}

/** Включить/выключить скилл в активном профиле. Нет записи = выключен, поэтому false чистит запись. */
export async function setSkillEnabled(id: string, enabled: boolean): Promise<void> {
  await ensureSeeded();
  if (!isValidSkillName(id)) throw new Error('Invalid skill id');
  writeEnabled(id, enabled);
}

function writeEnabled(id: string, enabled: boolean): void {
  const map = { ...(store.get('skillsEnabled') ?? {}) };
  if (enabled) {
    map[id] = true;
  } else {
    delete map[id];
  }
  store.set('skillsEnabled', map);
}

// ============================================
// Импорт (Upload skill: zip или одиночный SKILL.md)
// ============================================

/** Импортировать скилл из модалки Upload. Возвращает id новой папки. */
export async function importSkill(payload: ImportSkillPayload): Promise<string> {
  await ensureSeeded();
  const id =
    payload.kind === 'zip'
      ? await importSkillFromZip(payload.bytes, payload)
      : await importSkillFromMd(payload);
  writeEnabled(id, true); // новое включается в профиле, где его добавили
  return id;
}

interface ImportOverrides {
  name?: string | null;
  description?: string | null;
}

/**
 * Одиночный SKILL.md. Валидный frontmatter → id из его name; невалидный →
 * синтез из полей модалки (без Названия — ошибка). Заполненные поля модалки
 * переопределяют description/metadata.displayName.
 */
async function importSkillFromMd(payload: ImportSkillPayload): Promise<string> {
  if (payload.bytes.byteLength > MAX_SKILL_MD_BYTES) {
    throw new Error('SKILL.md is too large (max 1 MB)');
  }
  const text = Buffer.from(payload.bytes).toString('utf8');
  const parsed = parseSkillMd(text);
  const check = parsed ? validateFrontmatter(parsed.data) : null;

  const overrideName = payload.name?.trim() || null;
  const overrideDescription = payload.description?.trim() || null;

  let id: string;
  let data: Record<string, unknown>;
  let body: string;
  if (parsed && check?.ok) {
    id = check.value.name;
    data = { ...parsed.data };
    body = parsed.body;
  } else {
    // Синтез frontmatter из полей модалки: файл без валидного frontmatter.
    if (!overrideName) {
      throw new Error('The file has no valid frontmatter — fill in the Name field');
    }
    const slug = slugifyName(overrideName);
    if (!slug) throw new Error('Name must contain letters or digits');
    if (!overrideDescription) {
      throw new Error('The file has no valid frontmatter — fill in the Description field');
    }
    id = slug;
    data = { name: id };
    body = parsed ? parsed.body : text;
  }

  applyOverrides(data, { name: overrideName, description: overrideDescription });
  const finalCheck = validateFrontmatter(data);
  if (!finalCheck.ok) throw new Error(finalCheck.error);

  if (await fileExists(skillDir(id))) throw new Error(`Skill "${id}" already exists`);
  await mkdir(skillDir(id), { recursive: true });
  await writeFile(skillMdPath(id), serializeSkillMd(data, body), 'utf8');
  return id;
}

/** Вписать переопределения модалки в frontmatter (description + metadata.displayName). */
function applyOverrides(data: Record<string, unknown>, overrides: ImportOverrides): void {
  if (overrides.description) data.description = overrides.description;
  if (overrides.name) {
    const metadata =
      data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
        ? { ...(data.metadata as Record<string, unknown>) }
        : {};
    metadata.displayName = overrides.name;
    data.metadata = metadata;
  }
}

// Мусор macOS-архиватора: ломает детект «единственной top-level папки» и не нужен в скилле.
function isJunkEntry(entryName: string): boolean {
  return (
    entryName.startsWith('__MACOSX/') ||
    entryName.split('/').some((part) => part === '.DS_Store' || part === '__MACOSX')
  );
}

// Защита от zip-slip/абсолютных путей/дисковых букв Windows.
function isUnsafeEntry(entryName: string): boolean {
  return (
    entryName.startsWith('/') ||
    entryName.includes('\\') ||
    /^[a-zA-Z]:/.test(entryName) ||
    entryName.split('/').some((part) => part === '..')
  );
}

/**
 * Zip-архив папки скилла. SKILL.md ищется в корне или в единственной top-level
 * папке (после игнора мусора macOS). Битый frontmatter — честная ошибка (синтез
 * для zip не делаем: id завязан на содержимое). Распаковка атомарная: во
 * временную `.tmp-<uuid>` внутри skillsDir → валидация → rename в `<id>`.
 * `expectId` — сверка для маркетплейса (id из манифеста обязан совпасть с
 * frontmatter name архива).
 */
async function importSkillFromZip(
  bytes: Uint8Array,
  overrides: ImportOverrides,
  expectId?: string,
): Promise<string> {
  if (bytes.byteLength > MAX_SKILL_ARCHIVE_BYTES) {
    throw new Error('Archive is too large (max 30 MB)');
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(Buffer.from(bytes));
  } catch {
    throw new Error('The file is not a valid zip archive');
  }

  const entries = zip.getEntries().filter((e) => !isJunkEntry(e.entryName));
  const fileEntries = entries.filter((e) => !e.isDirectory);
  if (fileEntries.length === 0) throw new Error('The archive is empty');
  if (fileEntries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`Too many files in the archive (max ${MAX_ARCHIVE_ENTRIES})`);
  }
  for (const e of fileEntries) {
    if (isUnsafeEntry(e.entryName)) {
      throw new Error(`Unsafe path in the archive: ${e.entryName}`);
    }
  }
  const totalSize = fileEntries.reduce((sum, e) => sum + e.header.size, 0);
  if (totalSize > MAX_UNPACKED_BYTES) {
    throw new Error('Unpacked skill is too large (max 100 MB)');
  }

  // SKILL.md в корне архива или в единственной top-level папке.
  let prefix = '';
  if (!fileEntries.some((e) => e.entryName === 'SKILL.md')) {
    const topLevel = Array.from(new Set(fileEntries.map((e) => e.entryName.split('/')[0])));
    const first = topLevel[0];
    if (topLevel.length === 1 && fileEntries.some((e) => e.entryName === `${first}/SKILL.md`)) {
      prefix = `${first}/`;
    } else {
      throw new Error('SKILL.md not found in the archive root');
    }
  }

  const mdEntry = fileEntries.find((e) => e.entryName === `${prefix}SKILL.md`);
  const parsed = parseSkillMd(mdEntry!.getData().toString('utf8'));
  if (!parsed) throw new Error("The archive's SKILL.md has no valid frontmatter");
  const check = validateFrontmatter(parsed.data);
  if (!check.ok) throw new Error(check.error);

  const id = check.value.name;
  if (expectId && id !== expectId) {
    throw new Error(`Archive skill name "${id}" does not match catalog id "${expectId}"`);
  }
  if (await fileExists(skillDir(id))) throw new Error(`Skill "${id}" already exists`);

  // Атомарность: распаковка в темп внутри skillsDir (rename на одном томе) →
  // при любой ошибке темп сносится, полураспакованный скилл не появляется.
  const tmpDir = join(getSkillsDir(), `.tmp-${randomUUID()}`);
  try {
    for (const e of fileEntries) {
      if (!e.entryName.startsWith(prefix)) continue;
      const rel = e.entryName.slice(prefix.length);
      if (!rel) continue;
      const target = resolve(tmpDir, rel);
      if (!target.startsWith(tmpDir + sep)) {
        throw new Error(`Unsafe path in the archive: ${e.entryName}`);
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, e.getData());
    }

    // Переопределения модалки — пересериализацией SKILL.md уже в темпе.
    if (overrides.name || overrides.description) {
      const data = { ...parsed.data };
      applyOverrides(data, overrides);
      const finalCheck = validateFrontmatter(data);
      if (!finalCheck.ok) throw new Error(finalCheck.error);
      await writeFile(join(tmpDir, 'SKILL.md'), serializeSkillMd(data, parsed.body), 'utf8');
    }

    await rename(tmpDir, skillDir(id));
  } catch (err) {
    await rm(tmpDir, { recursive: true, force: true });
    throw err;
  }
  return id;
}

// ============================================
// Маркетплейс (таб UI «Explore»)
// ============================================

/** Элемент витрины Explore (манифест как есть, без archive-пути). */
export interface SkillsMarketplaceItem {
  id: string;
  name: string;
  description: string;
}

/** Список скиллов удалённого каталога. */
export async function listSkillsMarketplace(): Promise<SkillsMarketplaceItem[]> {
  const entries = await fetchSkillsManifest();
  return entries.map(({ id, name, description }) => ({ id, name, description }));
}

/**
 * Скачать скилл из маркетплейса. Манифест перечитываем здесь сами (не доверяем
 * renderer'у), архив идёт через ту же zip-ветку импорта (лимиты/zip-slip/
 * атомарность) со сверкой id манифеста ↔ frontmatter name.
 */
export async function downloadMarketplaceSkill(id: string): Promise<string> {
  await ensureSeeded();
  const entries = await fetchSkillsManifest();
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`Marketplace skill not found: ${id}`);
  const bytes = await fetchSkillArchive(resolveSkillAssetUrl(entry.archive));
  const skillId = await importSkillFromZip(bytes, {}, entry.id);
  writeEnabled(skillId, true); // новое включается в профиле, где его добавили
  return skillId;
}

// ============================================
// Интеграция с агентом (Discovery + load_skill)
// ============================================

/** Пара name+description включённого скилла для Discovery-блока системного промпта. */
export interface SkillPromptEntry {
  name: string;
  description: string;
}

/** Включённые скиллы для промпта (Discovery: только name+description, дёшево). */
export async function listEnabledSkillsForPrompt(): Promise<SkillPromptEntry[]> {
  const skills = await listSkills();
  return skills.filter((s) => s.enabled).map(({ name, description }) => ({ name, description }));
}

/** Результат load_skill: полный SKILL.md или файл из папки скилла. */
export type SkillToolResult =
  | {
      ok: true;
      skill: string;
      displayName: string | null;
      instructions: string;
      /** Файлы скилла (references/assets и пр.), которые можно дочитать параметром file. */
      files: string[];
      hasScripts: boolean;
      /** Приписка модели (например, «file не нужен — у скилла нет файлов»). */
      note?: string;
    }
  | { ok: true; skill: string; file: string; content: string; truncated: boolean }
  | {
      ok: false;
      error: string;
      hint?: string;
      availableFiles?: string[];
      availableSkills?: string[];
    };

/** Рекурсивный список файлов скилла (относительные пути) — без SKILL.md и scripts/. */
async function listSkillFiles(root: string, rel = ''): Promise<string[]> {
  const abs = rel ? join(root, rel) : root;
  let entries: Dirent[];
  try {
    entries = await readdir(abs, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (childRel === 'scripts') continue; // скрипты сознательно не показываем
      out.push(...(await listSkillFiles(root, childRel)));
    } else if (childRel !== 'SKILL.md') {
      out.push(childRel);
    }
  }
  return out;
}

// Подсказка-выход из файловой ветки: любая ошибка по `file` должна вести модель к
// правильному следующему шагу, иначе она может повторять запрос до maxSteps.
const FILE_ERROR_HINT =
  'Call load_skill with only the skill name (no "file") to get its instructions and the list of bundled files.';

/**
 * Чтение скилла для тула load_skill. Доступны только ВКЛЮЧЁННЫЕ скиллы. Без
 * `file` — полное тело SKILL.md (Activation) + список дочитываемых файлов; с
 * `file` — текстовый файл строго внутри папки скилла (references/assets), по
 * белому списку расширений, с капом размера. Файловая ветка самокорректирующаяся:
 * у скилла нет файлов → отдаём инструкции (то, что модель на самом деле искала);
 * ошибка пути/расширения → hint + список реально доступных файлов.
 */
export async function readSkillForTool(name: string, file?: string): Promise<SkillToolResult> {
  await ensureSeeded();
  // Неизвестное/мусорное имя (живой случай: модель протекла рассуждениями в аргумент) —
  // вернуть список реальных включённых имён, чтобы модель поправилась за один шаг.
  const unknown = async (): Promise<SkillToolResult> => ({
    ok: false,
    error: `Unknown skill: ${name}`,
    availableSkills: (await listSkills()).filter((s) => s.enabled).map((s) => s.name),
  });
  if (!isValidSkillName(name)) return unknown();
  const enabledMap = store.get('skillsEnabled') ?? {};
  const summary = await readSummary(name, enabledMap);
  if (!summary) return unknown();
  if (!summary.enabled) return { ok: false, error: `Skill "${name}" is disabled by the user` };

  const files = await listSkillFiles(skillDir(name));

  const instructions = async (note?: string): Promise<SkillToolResult> => {
    const parsed = parseSkillMd(await readFile(skillMdPath(name), 'utf8'));
    return {
      ok: true,
      skill: name,
      displayName: summary.displayName,
      instructions: parsed?.body ?? '',
      files,
      hasScripts: summary.hasScripts,
      ...(note ? { note } : {}),
    };
  };

  if (file === undefined) return instructions();

  // `file` при скилле без файлов = модель на самом деле хочет инструкции (частый
  // паттерн — выдуманный путь вида "instructions.md" в первом же вызове).
  if (files.length === 0) {
    return instructions(
      `This skill has no bundled files — the "file" parameter is not needed; returning the skill instructions instead.`,
    );
  }

  // Чтение файла скилла: путь строго внутри папки, только текстовые расширения.
  const target = resolve(skillDir(name), file);
  if (!target.startsWith(resolve(skillDir(name)) + sep)) {
    return {
      ok: false,
      error: `Invalid file path: ${file}`,
      hint: FILE_ERROR_HINT,
      availableFiles: files,
    };
  }
  const ext = target.slice(target.lastIndexOf('.')).toLowerCase();
  if (!TOOL_FILE_EXTENSIONS.includes(ext)) {
    return {
      ok: false,
      error: `Only text files can be read (${TOOL_FILE_EXTENSIONS.join(', ')})`,
      hint: FILE_ERROR_HINT,
      availableFiles: files,
    };
  }
  let buf: Buffer;
  try {
    buf = await readFile(target);
  } catch {
    return {
      ok: false,
      error: `File not found in skill "${name}": ${file}`,
      hint: FILE_ERROR_HINT,
      availableFiles: files,
    };
  }
  const truncated = buf.byteLength > TOOL_FILE_READ_CAP;
  const content = buf.subarray(0, TOOL_FILE_READ_CAP).toString('utf8');
  return { ok: true, skill: name, file, content, truncated };
}
