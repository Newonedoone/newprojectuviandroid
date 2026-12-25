// ============================================
// SPEAKER GALLERY — локальная галерея голосов «{имя → отпечаток}»
// ============================================
// Крошечное хранилище узнаваемых собеседников: workspace/speakers.json, по записи
// на человека — имя + центроид L2-нормированных эмбеддингов (+служебное).
// Галерея хранится локально без шифрования, владелец может её удалить.
// Для авторизации голоса не используются.
// Повторный энроллмент того же имени ДОКИДЫВАЕТ сэмпл в running-центроид — чем больше
// сэмплов, тем устойчивее узнавание. Матч — косинус до центроидов (вектора юнитарные,
// косинус = dot; центроид нормализуем при сравнении).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { getWorkspaceDir } from '../paths';
import { MODEL_FILE } from './embedder';

export interface SpeakerRecord {
  id: string;
  name: string;
  /** Running-среднее L2-нормированных эмбеддингов (само по себе НЕ юнитарное). */
  centroid: number[];
  /** Сколько голосовых сэмплов легло в центроид. */
  samples: number;
  createdAt: string;
}

/** Публичная форма записи для UI (без тяжёлого центроида). */
export interface SpeakerEntry {
  id: string;
  name: string;
  samples: number;
  createdAt: string;
}

function galleryPath(): string {
  return join(getWorkspaceDir(), 'speakers.json');
}

// Кэш в памяти: файл маленький, но читать его на каждую реплику незачем.
let cache: SpeakerRecord[] | null = null;

async function load(): Promise<SpeakerRecord[]> {
  if (cache) return cache;
  try {
    const raw = await readFile(galleryPath(), 'utf8');
    const parsed = JSON.parse(raw) as { model?: string; speakers?: SpeakerRecord[] };
    // Версионирование пространства эмбеддингов: записи, снятые ДРУГОЙ моделью,
    // несравнимы с текущей (даже при равной размерности) — тихо сравнивать нельзя.
    // Мисматч ⇒ галерея пуста, голоса регистрируются заново (лог объясняет почему).
    if (parsed.model !== MODEL_FILE) {
      if (parsed.speakers?.length) {
        console.warn(
          `[Speakers] gallery was built with "${parsed.model ?? 'unknown'}", ` +
            `current model is "${MODEL_FILE}" — voices must be re-enrolled`,
        );
      }
      cache = [];
    } else {
      cache = Array.isArray(parsed.speakers) ? parsed.speakers : [];
    }
  } catch {
    cache = []; // нет файла/битый JSON → пустая галерея (файл перезапишется первым энроллом)
  }
  return cache;
}

async function persist(): Promise<void> {
  await mkdir(getWorkspaceDir(), { recursive: true });
  await writeFile(
    galleryPath(),
    JSON.stringify({ model: MODEL_FILE, speakers: cache ?? [] }, null, 2),
    'utf8',
  );
}

/** Список для UI/инструментов (без центроидов). */
export async function listSpeakers(): Promise<SpeakerEntry[]> {
  const all = await load();
  return all.map(({ id, name, samples, createdAt }) => ({ id, name, samples, createdAt }));
}

/** Галерея пуста? (пустая ⇒ матчить не с чем и метки не ставятся). */
export async function isGalleryEmpty(): Promise<boolean> {
  return (await load()).length === 0;
}

// Кап эффективного веса центроида в running-среднем: новый сэмпл всегда весит не
// меньше 1/CENTROID_MAX_WEIGHT. Иначе с ростом samples (авто-подкрепление)
// центроид «замуровывается» — перестаёт адаптироваться к смене микрофона/комнаты, а
// счётчик samples продолжает честно расти (для UI).
const CENTROID_MAX_WEIGHT = 10;

/**
 * Привязать сэмпл голоса к имени: имя новое → новая запись, существующее (без учёта
 * регистра) → докидываем в running-центроид. Возвращает запись и created-флаг.
 */
export async function enrollSample(
  name: string,
  embedding: Float32Array,
): Promise<{ created: boolean; entry: SpeakerEntry }> {
  const all = await load();
  const clean = name.replace(/\s+/g, ' ').trim();
  const existing = all.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (existing) {
    const n = Math.min(existing.samples, CENTROID_MAX_WEIGHT);
    existing.centroid = existing.centroid.map((v, i) => (v * n + embedding[i]) / (n + 1));
    existing.samples = existing.samples + 1;
    await persist();
    const { id, name: nm, samples, createdAt } = existing;
    return { created: false, entry: { id, name: nm, samples, createdAt } };
  }
  const record: SpeakerRecord = {
    id: randomUUID(),
    name: clean,
    centroid: Array.from(embedding),
    samples: 1,
    createdAt: new Date().toISOString(),
  };
  all.push(record);
  await persist();
  const { id, name: nm, samples, createdAt } = record;
  return { created: true, entry: { id, name: nm, samples, createdAt } };
}

/** Удалить запись по id (UI). true, если была. */
export async function removeSpeakerById(id: string): Promise<boolean> {
  const all = await load();
  const next = all.filter((s) => s.id !== id);
  if (next.length === all.length) return false;
  cache = next;
  await persist();
  return true;
}

/** Удалить запись по имени без учёта регистра (инструмент forget_speaker). */
export async function removeSpeakerByName(name: string): Promise<boolean> {
  const all = await load();
  const target = name.trim().toLowerCase();
  const next = all.filter((s) => s.name.toLowerCase() !== target);
  if (next.length === all.length) return false;
  cache = next;
  await persist();
  return true;
}

/**
 * Ближайший спикер по косинусу к центроидам. Возвращает лучшего с его score —
 * порог «свой/незнакомый» применяет вызывающий (speakers/index), здесь только математика.
 */
export async function matchEmbedding(
  embedding: Float32Array,
): Promise<{ name: string; score: number } | null> {
  const all = await load();
  if (all.length === 0) return null;
  let best: { name: string; score: number } | null = null;
  for (const s of all) {
    // Центроид — среднее юнитарных векторов, нормализуем перед косинусом.
    let dot = 0;
    let norm = 0;
    for (let i = 0; i < s.centroid.length; i++) {
      dot += s.centroid[i] * embedding[i];
      norm += s.centroid[i] * s.centroid[i];
    }
    const score = dot / (Math.sqrt(norm) || 1);
    if (!best || score > best.score) best = { name: s.name, score };
  }
  return best;
}
