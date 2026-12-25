// ============================================
// Маркетплейс аватаров (удалённый источник)
// ============================================
// Единая точка конфигурации удалённого каталога аватаров. Чтобы переключить
// источник (другой хост / ветка / зеркало / свой объектный сторадж) — поменять
// ТОЛЬКО MARKETPLACE_INDEX_URL, остальное резолвится относительно него.
//
// Вся сеть идёт в main (через electron `net.fetch`): main владеет файлами в
// workspace/avatars, и так мы не трогаем CSP renderer'а (никаких внешних хостов
// в connect-src/img-src). Renderer общается с маркетплейсом только через IPC.

import { net } from 'electron';
import type { AvatarLicense } from './license';

/** URL манифеста каталога. Базовый адрес, относительно которого резолвятся пути файлов. */
export const MARKETPLACE_INDEX_URL =
  'https://raw.githubusercontent.com/uviapp/uvi-avatars/main/index.json';

/**
 * Запись аватара в манифесте `index.json` (schemaVersion 2; пути —
 * относительно index.json). Новые поля необязательные — манифест v1 без них
 * читается как раньше. Правила заполнения — README репо uviapp/uvi-avatars.
 */
export interface MarketplaceEntry {
  /** UUID, выдаётся один раз и навсегда. */
  id: string;
  /** Отображаемое имя (кураторское). */
  name: string;
  vrm: string;
  thumbnail: string;
  /**
   * Кураторское имя автора — ТОЛЬКО когда в файле пусто или не латиница
   * (`VRoidプロジェクト` → `VRoid Project`); иначе в файле как есть.
   */
  author?: string;
  /** Ссылка на страницу автора — ей закрывается обязательный credit. */
  authorUrl?: string;
  /** Блок лицензии, извлечённый из .vrm тем же экстрактором (руками не правится). */
  license?: AvatarLicense;
  /** Страница модели на Hub — запись должной осмотрительности, приложение не читает. */
  source?: string;
  /** Дата проверки условий (YYYY-MM-DD) — приложение не читает. */
  checkedAt?: string;
}

interface MarketplaceManifest {
  schemaVersion?: number;
  avatars?: MarketplaceEntry[];
}

/** Резолв относительного пути из манифеста в абсолютный URL (от расположения index.json). */
export function resolveAssetUrl(relativePath: string): string {
  return new URL(relativePath, MARKETPLACE_INDEX_URL).toString();
}

/** Скачать и распарсить манифест. Возвращает список записей (пустой, если поля нет). */
export async function fetchManifest(): Promise<MarketplaceEntry[]> {
  const res = await net.fetch(MARKETPLACE_INDEX_URL);
  if (!res.ok) throw new Error(`Marketplace index HTTP ${res.status}`);
  const data = (await res.json()) as MarketplaceManifest;
  return Array.isArray(data.avatars) ? data.avatars : [];
}

/** Скачать бинарь по URL → Uint8Array. */
export async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`Download HTTP ${res.status}: ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}
