import { ipcRenderer } from 'electron';

// Каталог VRM-аватаров (зеркало src/main/ipc/avatars.ts, домен `avatars:`).
// Внимание: это ОТДЕЛЬНЫЙ API от avatarApi (transform положения модели) —
// здесь управление списком моделей и выбором текущей.

/**
 * Нормализованная лицензия VRM-модели (зеркало `AvatarLicense` из
 * src/main/avatars/license.ts). Извлекается в main из меты .vrm;
 * всё неразобранное — 'unknown'.
 */
export interface AvatarLicense {
  specVersion: '0.x' | '1.0';
  /** Название из файла — в UI не рендерится (запись происхождения). */
  title: string | null;
  author: string | null;
  /** Контакт автора — не обязательно URL. */
  contact: string | null;
  /** Полные условия (страница лицензии VRoid Hub / vrm.dev). */
  licenseUrl: string | null;
  redistribution: 'allow' | 'disallow' | 'unknown';
  modification: 'allow' | 'disallow' | 'unknown';
  credit: 'required' | 'unnecessary' | 'unknown';
  commercial: 'allow' | 'personalOnly' | 'disallow' | 'unknown';
}

/** Мета аватара + inline-превью (data URL) или null, если ещё не сгенерировано. */
export interface AvatarSummary {
  id: string;
  name: string;
  builtin: boolean;
  createdAt: string;
  /** Лицензия из .vrm или null (не разобралась / мета записана до появления поля). */
  license: AvatarLicense | null;
  /** Кураторское имя автора (из манифеста витрины, у импортов null). */
  author: string | null;
  /** Ссылка на страницу автора (из манифеста витрины, у импортов null). */
  authorUrl: string | null;
  thumbnail: string | null;
  /** false — дефолтный аватар приложения, удалять нельзя (UI прячет кнопку). */
  deletable: boolean;
  /** Другие профили, где аватар выбран: пока список не пуст, удалять нельзя. */
  usedInProfiles: string[];
}

/** Элемент витрины маркетплейса (удалённый каталог). */
export interface MarketplaceItem {
  id: string;
  name: string;
  thumbnail: string | null;
  /** Лицензия из манифеста (тот же формат, что у локальной меты) или null. */
  license: AvatarLicense | null;
  author: string | null;
  authorUrl: string | null;
}

export const avatarsApi = {
  list: () => ipcRenderer.invoke('avatars:list') as Promise<AvatarSummary[]>,
  getSelected: () => ipcRenderer.invoke('avatars:getSelected') as Promise<string | null>,
  getFile: (id: string) => ipcRenderer.invoke('avatars:getFile', id) as Promise<Uint8Array>,
  import: (payload: { name: string; vrm: Uint8Array; thumbnail?: string | null }) =>
    ipcRenderer.invoke('avatars:import', payload) as Promise<AvatarSummary>,
  setThumbnail: (id: string, dataUrl: string) =>
    ipcRenderer.invoke('avatars:setThumbnail', id, dataUrl) as Promise<void>,
  select: (id: string) => ipcRenderer.invoke('avatars:select', id) as Promise<void>,
  delete: (id: string) => ipcRenderer.invoke('avatars:delete', id) as Promise<void>,
  // Маркетплейс (удалённый каталог)
  marketplaceList: () =>
    ipcRenderer.invoke('avatars:marketplaceList') as Promise<MarketplaceItem[]>,
  download: (id: string) => ipcRenderer.invoke('avatars:download', id) as Promise<AvatarSummary>,
};

export type AvatarsApi = typeof avatarsApi;
