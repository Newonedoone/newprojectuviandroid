// ============================================
// Маркетплейс скиллов (удалённый источник, таб UI «Explore»)
// ============================================
// Единая точка конфигурации удалённого каталога скиллов — по образцу маркетплейса
// аватаров (src/main/avatars/marketplace.ts). Чтобы переключить источник (хост/
// ветка/зеркало) — поменять ТОЛЬКО SKILLS_MARKETPLACE_INDEX_URL, пути файлов
// резолвятся относительно него.
//
// Вся сеть идёт в main (electron `net.fetch`): main владеет файлами в
// workspace/skills и CSP renderer'а не трогаем. Renderer общается с витриной
// только через IPC (домен `skills:`).

import { net } from 'electron';

/** URL манифеста каталога скиллов. Базовый адрес для резолва относительных путей. */
export const SKILLS_MARKETPLACE_INDEX_URL =
  'https://raw.githubusercontent.com/uviapp/uvi-skills/main/index.json';

/**
 * Запись скилла в манифесте `index.json` (пути — относительно index.json).
 * `id` обязан совпадать с frontmatter `name` внутри архива — сверяется при
 * скачивании. `archive` — zip той же структуры, что принимает Upload skill.
 */
export interface MarketplaceSkillEntry {
  id: string;
  name: string;
  description: string;
  archive: string;
}

interface MarketplaceManifest {
  schemaVersion?: number;
  skills?: MarketplaceSkillEntry[];
}

/** Резолв относительного пути из манифеста в абсолютный URL (от расположения index.json). */
export function resolveSkillAssetUrl(relativePath: string): string {
  return new URL(relativePath, SKILLS_MARKETPLACE_INDEX_URL).toString();
}

/** Скачать и распарсить манифест. Возвращает список записей (пустой, если поля нет). */
export async function fetchSkillsManifest(): Promise<MarketplaceSkillEntry[]> {
  const res = await net.fetch(SKILLS_MARKETPLACE_INDEX_URL);
  if (!res.ok) throw new Error(`Skills marketplace index HTTP ${res.status}`);
  const data = (await res.json()) as MarketplaceManifest;
  return Array.isArray(data.skills) ? data.skills : [];
}

/** Скачать бинарь по URL → Uint8Array. */
export async function fetchSkillArchive(url: string): Promise<Uint8Array> {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`Download HTTP ${res.status}: ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}
