// ============================================
// Реестр профилей
// ============================================
// Профиль = персонаж: своя личность (AGENTS.md), анкета пользователя (USER.md),
// память (MEMORY.md), история (sessions/) и профильные настройки (config.json) в
// `workspace/profiles/<id>/`. Общее (аватары, скиллы, MCP, планировщик, логи) лежит
// в корне workspace. Реестр — `workspace/profiles.json`: список профилей и id
// активного. id — UUID навсегда (папка не переименовывается), имя — только подпись.
//
// Модуль намеренно «нижний»: его импортируют store.ts (фасад настроек), context/ и
// sessions/, поэтому сам он ничего из них не импортирует. Создание первого профиля
// и перенос старой установки — в profiles/index.ts (ensureProfiles).

import Store from 'electron-store';
import { join } from 'node:path';
import { getProfilesDir, getWorkspaceDir } from '../paths';

export interface ProfileMeta {
  id: string;
  name: string;
  createdAt: string;
}

const registry = new Store<{ activeId?: string; profiles?: ProfileMeta[] }>({
  name: 'profiles',
  cwd: getWorkspaceDir(),
});

// Кэш id активного профиля: фасад настроек спрашивает его на каждом get/set.
let activeId: string | null = null;

export function listProfiles(): ProfileMeta[] {
  return registry.get('profiles') ?? [];
}

/**
 * Id активного профиля. Сохранённый id не найден в списке (ручная правка файла) —
 * берём первый профиль. Профилей нет — ensureProfiles ещё не отработал: это ошибка
 * порядка старта, о ней лучше узнать сразу, чем читать настройки «в никуда».
 */
export function getActiveProfileId(): string {
  if (activeId) return activeId;
  const profiles = listProfiles();
  const stored = registry.get('activeId');
  const id = profiles.find((p) => p.id === stored)?.id ?? profiles[0]?.id;
  if (!id) throw new Error('No profiles yet: ensureProfiles() must run first');
  activeId = id;
  return id;
}

/** Папка профиля (по умолчанию — активного). */
export function getProfileDir(id: string = getActiveProfileId()): string {
  return join(getProfilesDir(), id);
}

/** Добавить профиль в реестр; `activate` — сразу сделать активным (одной записью). */
export function addProfile(meta: ProfileMeta, activate = false): void {
  const profiles = [...listProfiles(), meta];
  if (activate) {
    registry.set({ profiles, activeId: meta.id });
    activeId = meta.id;
  } else {
    registry.set('profiles', profiles);
  }
}

/**
 * Сделать профиль активным. Только запись в реестр: остальное (агент, окна, renderer)
 * перестраивает переключение в ipc/profiles.ts.
 */
export function setActiveProfileId(id: string): void {
  registry.set('activeId', id);
  activeId = id;
}

export function renameProfileMeta(id: string, name: string): void {
  registry.set(
    'profiles',
    listProfiles().map((p) => (p.id === id ? { ...p, name } : p)),
  );
}

export function removeProfileMeta(id: string): void {
  registry.set(
    'profiles',
    listProfiles().filter((p) => p.id !== id),
  );
}
