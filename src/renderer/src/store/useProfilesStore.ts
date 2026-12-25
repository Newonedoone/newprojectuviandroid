import { create } from 'zustand';
import { flushSessionWrites } from '@renderer/store/useSessionStore';

// Стор профилей-персонажей (домен IPC `profiles:`): зеркало списка для
// переключателя в сайдбаре. Мутаторы main возвращают свежий список — кладём целиком.
// Переключение main завершает перезагрузкой окна Home: renderer поднимается заново уже
// на новом профиле, поэтому после switchTo здесь ничего не сбрасываем.

/** Строка переключателя (выводится из типизации window). */
export type ProfileSummary = Awaited<ReturnType<typeof window.electronProfiles.list>>[number];

/** Откуда новый профиль: дефолтная Uvi или копия существующего. */
export type NewProfileSource = Parameters<typeof window.electronProfiles.create>[1];

/** Предел длины имени (зеркало PROFILE_NAME_MAX в main/profiles). */
export const PROFILE_NAME_MAX = 40;

interface ProfilesState {
  profiles: ProfileSummary[];
  /** Идёт переключение — до перезагрузки окна переключатель недоступен. */
  switching: boolean;

  refresh: () => Promise<void>;
  /** Создать профиль; возвращает его id. */
  create: (name: string, source: NewProfileSource) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Переключиться: дождаться записи истории, затем main меняет профиль и перезагружает окно. */
  switchTo: (id: string) => Promise<void>;
}

export const useProfilesStore = create<ProfilesState>((set, get) => ({
  profiles: [],
  switching: false,

  refresh: async () => set({ profiles: await window.electronProfiles.list() }),

  create: async (name, source) => {
    const before = new Set(get().profiles.map((p) => p.id));
    const profiles = await window.electronProfiles.create(name, source);
    set({ profiles });
    const created = profiles.find((p) => !before.has(p.id));
    if (!created) throw new Error('Created profile not found in the list');
    return created.id;
  },

  rename: async (id, name) => set({ profiles: await window.electronProfiles.rename(id, name) }),

  remove: async (id) => set({ profiles: await window.electronProfiles.delete(id) }),

  switchTo: async (id) => {
    set({ switching: true });
    try {
      await flushSessionWrites();
      await window.electronProfiles.switch(id);
    } catch (err) {
      set({ switching: false });
      throw err;
    }
  },
}));

/** Обновить список (превью аватара активного профиля сменилось). Ошибку только логируем. */
export function refreshProfiles(): void {
  void useProfilesStore
    .getState()
    .refresh()
    .catch((e) => console.error('[useProfilesStore] refresh failed:', e));
}
