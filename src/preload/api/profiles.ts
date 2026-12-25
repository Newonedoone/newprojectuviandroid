import { ipcRenderer } from 'electron';

// Профили-персонажи (зеркало src/main/ipc/profiles.ts, домен `profiles:`).
// Мутаторы возвращают свежий список — стор кладёт его целиком. После `switch` main
// перезагружает окно Home: renderer поднимается заново уже на новом профиле.

/** Строка переключателя профилей. */
export interface ProfileSummary {
  id: string;
  name: string;
  active: boolean;
  /** Превью выбранного аватара профиля (data URL) или null — превью ещё не сгенерировано. */
  avatarThumbnail: string | null;
}

/** Откуда новый профиль: дефолтная Uvi или копия существующего (без истории). */
export type NewProfileSource = { kind: 'default' } | { kind: 'copy'; fromId: string };

export const profilesApi = {
  list: () => ipcRenderer.invoke('profiles:list') as Promise<ProfileSummary[]>,
  create: (name: string, source: NewProfileSource) =>
    ipcRenderer.invoke('profiles:create', name, source) as Promise<ProfileSummary[]>,
  rename: (id: string, name: string) =>
    ipcRenderer.invoke('profiles:rename', id, name) as Promise<ProfileSummary[]>,
  delete: (id: string) => ipcRenderer.invoke('profiles:delete', id) as Promise<ProfileSummary[]>,
  switch: (id: string) => ipcRenderer.invoke('profiles:switch', id) as Promise<void>,
};

export type ProfilesApi = typeof profilesApi;
