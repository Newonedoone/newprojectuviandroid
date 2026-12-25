import { ipcRenderer } from 'electron';

// Каталог скиллов Agent Skills (зеркало src/main/ipc/skills.ts, домен `skills:`).
// Мутаторы возвращают свежий список SkillSummary[] — стор кладёт его целиком.
// После мутаций renderer сам дёргает agent:refreshContext (Discovery-блок промпта
// зависит от каталога) — централизовано в useSkillsStore.

/** Саммари скилла для списка (Added) и Discovery. */
export interface SkillSummary {
  /** id = имя папки в workspace/skills = frontmatter name (слаг по спеке). */
  id: string;
  name: string;
  /** Человекочитаемое название (metadata.displayName) или null — показывать name. */
  displayName: string | null;
  description: string;
  enabled: boolean;
  /** Есть scripts/ — храним, но не исполняем (бейдж «Contains scripts»). */
  hasScripts: boolean;
  /** Дефолтный скилл, поставляемый с приложением. */
  builtin: boolean;
  /** Другие профили, где скилл включён: пока список не пуст, удалять нельзя. */
  usedInProfiles: string[];
}

/** Полный скилл для страницы редактирования. */
export interface SkillDetails {
  summary: SkillSummary;
  /** Markdown-тело SKILL.md без frontmatter. */
  body: string;
}

/** Поля страницы создания/редактирования скилла. */
export interface SkillEditorFields {
  name: string;
  description: string;
  body: string;
}

/** Полезная нагрузка модалки Upload skill. */
export interface ImportSkillPayload {
  /** `zip` — архив папки скилла; `md` — одиночный SKILL.md. */
  kind: 'zip' | 'md';
  bytes: Uint8Array;
  /** Опциональные переопределения из полей модалки. */
  name?: string | null;
  description?: string | null;
}

/** Элемент витрины Explore (удалённый каталог). */
export interface SkillsMarketplaceItem {
  id: string;
  name: string;
  description: string;
}

export const skillsApi = {
  list: () => ipcRenderer.invoke('skills:list') as Promise<SkillSummary[]>,
  get: (id: string) => ipcRenderer.invoke('skills:get', id) as Promise<SkillDetails>,
  create: (fields: SkillEditorFields) =>
    ipcRenderer.invoke('skills:create', fields) as Promise<SkillSummary[]>,
  update: (id: string, fields: SkillEditorFields) =>
    ipcRenderer.invoke('skills:update', id, fields) as Promise<SkillSummary[]>,
  delete: (id: string) => ipcRenderer.invoke('skills:delete', id) as Promise<SkillSummary[]>,
  disableInOtherProfiles: (id: string) =>
    ipcRenderer.invoke('skills:disableInOtherProfiles', id) as Promise<SkillSummary[]>,
  setEnabled: (id: string, enabled: boolean) =>
    ipcRenderer.invoke('skills:setEnabled', id, enabled) as Promise<SkillSummary[]>,
  import: (payload: ImportSkillPayload) =>
    ipcRenderer.invoke('skills:import', payload) as Promise<SkillSummary[]>,
  // Маркетплейс (удалённый каталог)
  marketplaceList: () =>
    ipcRenderer.invoke('skills:marketplaceList') as Promise<SkillsMarketplaceItem[]>,
  download: (id: string) => ipcRenderer.invoke('skills:download', id) as Promise<SkillSummary[]>,
};

export type SkillsApi = typeof skillsApi;
