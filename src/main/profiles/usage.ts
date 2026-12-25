// ============================================
// Общие каталоги в других профилях
// ============================================
// Аватары, скиллы и коннекторы общие, а «пользуются» ими профили: выбранный аватар,
// включённые скилл и коннектор. Отсюда проверки удаления («используется в профилях
// X, Y») и кнопка «Выключить в этих профилях». Читаем и правим настройки НЕАКТИВНЫХ
// профилей прямо в их файлах: у неактивного профиля ничего не запущено, это просто
// правка его config.json. Активный профиль сюда не входит — его состояние вызывающие
// видят и меняют штатно, через store.

import type Store from 'electron-store';
import { profileSettingsAt, type ProfileSettings } from '../store';
import { getActiveProfileId, getProfileDir, listProfiles } from './registry';

/** Мапы включённости общих каталогов в настройках профиля. */
type FlagMapKey = 'skillsEnabled' | 'connectorsEnabled';

function otherProfiles(): { name: string; settings: Store<ProfileSettings> }[] {
  const active = getActiveProfileId();
  return listProfiles()
    .filter((p) => p.id !== active)
    .map((p) => ({ name: p.name, settings: profileSettingsAt(getProfileDir(p.id)) }));
}

// id элемента каталога → имена других профилей, которые им пользуются.
function usage(collect: (settings: Store<ProfileSettings>) => string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const profile of otherProfiles()) {
    for (const id of collect(profile.settings)) {
      result.set(id, [...(result.get(id) ?? []), profile.name]);
    }
  }
  return result;
}

/** Где ещё включены скиллы/коннекторы: id → имена других профилей. */
export function flagUsageInOtherProfiles(key: FlagMapKey): Map<string, string[]> {
  return usage((settings) =>
    Object.entries(settings.get(key) ?? {})
      .filter(([, on]) => on === true)
      .map(([id]) => id),
  );
}

/** Где ещё выбраны аватары: id аватара → имена других профилей. */
export function avatarUsageInOtherProfiles(): Map<string, string[]> {
  return usage((settings) => {
    const id = settings.get('selectedAvatarId');
    return id ? [id] : [];
  });
}

/**
 * Убрать запись id из мапы во всех других профилях: кнопка «Выключить в этих профилях»
 * и уборка за удалённым скиллом/коннектором.
 */
export function clearFlagInOtherProfiles(key: FlagMapKey, id: string): void {
  for (const { settings } of otherProfiles()) {
    const map = { ...(settings.get(key) ?? {}) };
    if (!(id in map)) continue;
    delete map[id];
    settings.set(key, map);
  }
}
