// ============================================
// Профили
// ============================================
// Реестр и папки профилей — profiles/registry.ts; здесь — операции над профилями:
// создание профиля по умолчанию при старте, список для переключателя, создание,
// переименование и удаление. Само переключение трогает окна и агента, поэтому живёт
// уровнем выше — в ipc/profiles.ts.

import { shell } from 'electron';
import { mkdirSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_SKILL_IDS } from '../skills';
import { avatarThumbnailFor } from '../avatars';
import { seedProfileDocs } from '../context';
import { profileSettingsAt, type ProfileSettings } from '../store';
import {
  addProfile,
  getActiveProfileId,
  getProfileDir,
  listProfiles,
  removeProfileMeta,
  renameProfileMeta,
  type ProfileMeta,
} from './registry';
import { migrateLegacyWorkspace } from './migrate';

/** Имя первого профиля соответствует стартовой персоне Uvi. */
const DEFAULT_PROFILE_NAME = 'Uvi';

/** Предел длины имени профиля (строка переключателя в сайдбаре). */
export const PROFILE_NAME_MAX = 40;

// Что берёт копия профиля: настройки и личность с памятью. История (sessions/) — нет.
const COPIED_FILES = ['config.json', 'AGENTS.md', 'USER.md', 'MEMORY.md'];

/** Строка переключателя профилей. */
export interface ProfileSummary {
  id: string;
  name: string;
  active: boolean;
  /** Превью выбранного аватара профиля (data URL) или null — превью ещё не сгенерировано. */
  avatarThumbnail: string | null;
}

/** Откуда новый профиль: дефолтная Uvi (шаблоны, пустые модули) или копия существующего. */
export type NewProfileSource = { kind: 'default' } | { kind: 'copy'; fromId: string };

/** Настройки профиля с нуля: включены дефолтные скиллы, остальное — дефолты ключей. */
function defaultProfileSettings(): Partial<ProfileSettings> {
  return { skillsEnabled: Object.fromEntries(DEFAULT_SKILL_IDS.map((id) => [id, true])) };
}

function requireProfile(id: string): ProfileMeta {
  const profile = listProfiles().find((p) => p.id === id);
  if (!profile) throw new Error(`Unknown profile: ${id}`);
  return profile;
}

/** Имя без краевых пробелов, непустое, в пределе длины и уникальное без учёта регистра. */
function cleanProfileName(name: string, exceptId?: string): string {
  const clean = name.trim();
  if (!clean) throw new Error('Profile name is required');
  if (clean.length > PROFILE_NAME_MAX) {
    throw new Error(`Profile name is too long (max ${PROFILE_NAME_MAX} characters)`);
  }
  const key = clean.toLocaleLowerCase();
  if (listProfiles().some((p) => p.id !== exceptId && p.name.toLocaleLowerCase() === key)) {
    throw new Error(`A profile named "${clean}" already exists`);
  }
  return clean;
}

/**
 * Убедиться, что есть хотя бы один профиль. Первый запуск (и первый запуск версии с
 * профилями) создаёт профиль по умолчанию: старую установку переносит в него, чистой
 * кладёт стартовые настройки (документы-шаблоны дописывает seedProfileDocs). Синхронно
 * и до регистрации IPC: оркестратор читает профильные настройки уже при создании.
 */
export function ensureProfiles(): void {
  if (listProfiles().length > 0) return;
  const id = randomUUID();
  const dir = getProfileDir(id);
  mkdirSync(dir, { recursive: true });
  const migrated = migrateLegacyWorkspace(dir);
  if (!migrated) profileSettingsAt(dir).set(defaultProfileSettings());
  addProfile({ id, name: DEFAULT_PROFILE_NAME, createdAt: new Date().toISOString() }, true);
  console.log(`[profiles] default profile created${migrated ? ' from the legacy workspace' : ''}`);
}

/** Профили для переключателя: порядок создания, активный помечен, с превью аватара. */
export async function listProfileSummaries(): Promise<ProfileSummary[]> {
  const activeId = getActiveProfileId();
  return Promise.all(
    listProfiles().map(async (p) => ({
      id: p.id,
      name: p.name,
      active: p.id === activeId,
      avatarThumbnail: await avatarThumbnailFor(
        profileSettingsAt(getProfileDir(p.id)).get('selectedAvatarId'),
      ),
    })),
  );
}

/**
 * Создать профиль (неактивным — переключение отдельным шагом). Копия берёт настройки
 * (вместе с ключами провайдеров и включёнными скиллами/коннекторами), AGENTS.md,
 * USER.md и MEMORY.md, но не историю; дефолтная — шаблоны Юви и пустые модули.
 */
export async function createProfile(name: string, source: NewProfileSource): Promise<ProfileMeta> {
  const clean = cleanProfileName(name);
  if (source.kind === 'copy') requireProfile(source.fromId);
  const id = randomUUID();
  const dir = getProfileDir(id);
  await mkdir(dir, { recursive: true });
  if (source.kind === 'copy') {
    const from = getProfileDir(source.fromId);
    for (const file of COPIED_FILES) await copyIfExists(join(from, file), join(dir, file));
  } else {
    profileSettingsAt(dir).set(defaultProfileSettings());
  }
  await seedProfileDocs(dir); // недостающие документы — шаблонами
  const meta: ProfileMeta = { id, name: clean, createdAt: new Date().toISOString() };
  addProfile(meta);
  console.log(`[profiles] profile created (${source.kind})`);
  return meta;
}

async function copyIfExists(from: string, to: string): Promise<void> {
  try {
    await copyFile(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

export function renameProfile(id: string, name: string): void {
  requireProfile(id);
  renameProfileMeta(id, cleanProfileName(name, id));
}

/**
 * Удалить профиль: папку — в системную Корзину (там личность, память и вся история —
 * случайное удаление можно отменить). Активный профиль не удаляется (сначала
 * переключиться), а значит и последний. Нет Корзины (бывает на Linux) — удаляем насовсем.
 */
export async function deleteProfile(id: string): Promise<void> {
  requireProfile(id);
  if (id === getActiveProfileId()) throw new Error('The active profile cannot be deleted');
  const dir = getProfileDir(id);
  removeProfileMeta(id);
  try {
    await shell.trashItem(dir);
  } catch (e) {
    console.warn('[profiles] moving the profile folder to Trash failed, deleting it:', e);
    await rm(dir, { recursive: true, force: true });
  }
  console.log('[profiles] profile deleted');
}
