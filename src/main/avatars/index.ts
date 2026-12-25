// ============================================
// Каталог VRM-аватаров (рабочая папка)
// ============================================
// Владелец пользовательских и дефолтных 3D-моделей агента. Один аватар = три
// файла в workspace/avatars/ (по образцу sessions/):
//   <id>.vrm  — сама модель;
//   <id>.png  — превью-картинка (у дефолта копируется при сиде из resources, у
//               витрины скачивается; иначе генерируется в renderer офскрин-
//               рендером, см. lib/avatar-thumbnail.ts — мы её НЕ рендерим в
//               цикле, чтобы не жечь CPU/GPU на каталоге);
//   <id>.json — мета { id, name, builtin, createdAt, license, author, authorUrl }
//               (лицензия/автор: `license` извлекается из .vrm при
//               импорте/сиде/скачивании, `author`/`authorUrl` — кураторские
//               поля манифеста витрины, копируются при скачивании).
// Живёт в main: это fs-доступ. Renderer работает с каталогом только через IPC
// (домен `avatars:`). Какая модель грузится в движок — определяет selectedAvatarId
// в electron-store (заменяет прежнюю константу DEFAULT_MODEL_URL).

import {
  access,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { getAvatarsDir, getBundledResourcesDir } from '../paths';
import { store } from '../store';
import { avatarUsageInOtherProfiles } from '../profiles/usage';
import { fetchManifest, fetchBytes, resolveAssetUrl } from './marketplace';
import {
  extractAvatarLicense,
  GLB_JSON_OFFSET,
  glbJsonEnd,
  sanitizeLicense,
  type AvatarLicense,
} from './license';

/** Мета одного аватара (содержимое <id>.json). */
export interface AvatarMeta {
  id: string;
  /** Отображаемое имя в каталоге. */
  name: string;
  /** true — дефолт, поставляемый с приложением (сиден из resources). */
  builtin: boolean;
  /** ISO-таймстемп создания/импорта. */
  createdAt: string;
  /**
   * Лицензия из меты .vrm (экстрактор ./license) или null — не
   * разобралась (битый файл, нет VRM-меты) либо мета записана до появления
   * поля. Руками не правится: при скачивании перечитывается из байтов.
   */
  license: AvatarLicense | null;
  /**
   * Кураторское имя автора — единственное с authorUrl, что НЕ выводится из
   * байтов: копируется из манифеста витрины при скачивании (только там, где в
   * файле пусто или не латиница); у импортов и дефолта null → UI берёт
   * license.author.
   */
  author: string | null;
  /** Ссылка на страницу автора из манифеста (ей закрывается credit); у импортов null. */
  authorUrl: string | null;
}

/** Саммари для списка в renderer: мета + inline-превью (data URL) или null, если ещё нет. */
export interface AvatarSummary extends AvatarMeta {
  thumbnail: string | null;
  /**
   * У защищённого аватара кнопка удаления скрыта. Проверку по ID
   * повторяет deleteAvatar в main. Флаг вычисляется при чтении.
   */
  deletable: boolean;
  /**
   * Другие профили, где этот аватар выбран: пока список не пуст, удалять
   * нельзя — тот профиль молча откатился бы на модель по умолчанию.
   */
  usedInProfiles: string[];
}

/** Полезная нагрузка импорта загруженного пользователем аватара. */
export interface ImportAvatarPayload {
  name: string;
  /** Байты .vrm-файла. */
  vrm: Uint8Array;
  /** Превью (data URL `data:image/png;base64,...`) или null — сгенерируется лениво. */
  thumbnail?: string | null;
}

// Дефолтные аватары, поставляемые с приложением. Лежат в resources/avatars/ и
// сидятся в workspace по id (см. seedDefaultAvatars): сид идемпотентен, удаление
// дефолта запоминается в seededAvatarIds (не воскрешаем).
// id — UUID, как у пользовательских импортов и у витрины (репо uviapp/uvi-avatars):
// одно id-пространство без семантики (ни позиция, ни имя, ни имя приложения —
// ребрендинг ничего не ломает). id выдаётся один раз и НИКОГДА не меняется — на
// него завязаны файлы workspace и selectedAvatarId в профилях.
// Встроенная модель Uvi поставляется в default.vrm. На старых установках
// прежний аватар Aria (avatar-1) остаётся в каталоге, если пользователь
// его не удалил. Защита от удаления действует только для PROTECTED_AVATAR_ID.
// `thumbnail` — готовое превью рядом с моделью в resources/avatars:
// сид копирует его в workspace, и renderer не тянет .vrm ради ленивой генерации.
// PNG — вывод того же генератора (lib/avatar-thumbnail.ts) на retina, 640×800;
// перегенерировать при смене внешнего вида модели или генератора.
const DEFAULT_AVATARS: { id: string; file: string; name: string; thumbnail?: string }[] = [
  {
    id: 'fcc5c134-5c00-4929-9490-3afc380abef1',
    file: 'default.vrm',
    name: 'Uvi',
    thumbnail: 'default.png',
  },
];

/**
 * Id прежних вшитых дефолтов, на которых `selectedAvatarId` мог остаться «по
 * умолчанию» (пользователь выбора не делал — получил то, что было засижено).
 * При первом сиде НОВОГО дефолта такой выбор переключаем на него; любой другой
 * выбор (пользовательский/скачанный) не трогаем. Только для переезда дефолта,
 * к сортировке/защите отношения не имеет.
 */
const LEGACY_DEFAULT_IDS = ['avatar-1'];

/** Дефолтный выбранный аватар при первом запуске. */
const DEFAULT_SELECTED_ID = DEFAULT_AVATARS[0].id;

/**
 * Неудаляемый аватар (первый дефолт): дефолтную модель приложения удалить нельзя —
 * сменить на другую можно. Защита по id, а не по
 * builtin-флагу (флаг — дескриптивный факт «как попал в каталог», на него не
 * опираемся).
 */
const PROTECTED_AVATAR_ID = DEFAULT_AVATARS[0].id;

/** Ранг дефолтов для сортировки списка: пресид-дефолты по порядку, затем остальные. */
function defaultRank(id: string): number {
  const i = DEFAULT_AVATARS.findIndex((d) => d.id === id);
  return i === -1 ? DEFAULT_AVATARS.length : i;
}

/** Собрать саммари для renderer из меты (+ вычисляемые неудаляемость и использование). */
function toSummary(
  meta: AvatarMeta,
  thumbnail: string | null,
  usedInProfiles: string[] = [],
): AvatarSummary {
  return { ...meta, thumbnail, deletable: meta.id !== PROTECTED_AVATAR_ID, usedInProfiles };
}

function vrmPath(id: string): string {
  return join(getAvatarsDir(), `${id}.vrm`);
}

function pngPath(id: string): string {
  return join(getAvatarsDir(), `${id}.png`);
}

function metaPath(id: string): string {
  return join(getAvatarsDir(), `${id}.json`);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Мета на диске: поля у старых записей могут отсутствовать. */
type StoredMeta = Omit<AvatarMeta, 'license' | 'author' | 'authorUrl'> &
  Partial<Pick<AvatarMeta, 'license' | 'author' | 'authorUrl'>>;

// Сид не перезаписывает старую копию Uvi. Для каталога берём актуальные условия
// из поставляемой модели один раз за процесс, без чтения геометрии и текстур.
let bundledLicense: Promise<AvatarLicense | null> | undefined;

async function readBundledLicense(): Promise<AvatarLicense | null> {
  const def = DEFAULT_AVATARS[0];
  const file = await open(join(getBundledResourcesDir(), 'avatars', def.file), 'r');
  try {
    const header = Buffer.alloc(GLB_JSON_OFFSET);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const end = glbJsonEnd(header.subarray(0, bytesRead));
    if (end > (await file.stat()).size) throw new Error('Truncated avatar metadata');
    const bytes = Buffer.alloc(end);
    const chunk = await file.read(bytes, 0, end, 0);
    return extractAvatarLicense(bytes.subarray(0, chunk.bytesRead), def.name);
  } finally {
    await file.close();
  }
}

async function readMeta(id: string): Promise<AvatarMeta | null> {
  try {
    const parsed = JSON.parse(await readFile(metaPath(id), 'utf8')) as StoredMeta;
    let license = parsed.license ?? null;
    // У старых установок в JSON остался запрет на распространение или нет лицензии.
    if (id === DEFAULT_SELECTED_ID && license?.redistribution !== 'allow') {
      bundledLicense ??= readBundledLicense().catch((err) => {
        console.warn('[avatars] Failed to read bundled avatar license:', err);
        return null;
      });
      license = (await bundledLicense) ?? license;
    }
    return {
      ...parsed,
      license,
      author: parsed.author ?? null,
      authorUrl: parsed.authorUrl ?? null,
    };
  } catch {
    return null;
  }
}

async function writeMeta(meta: AvatarMeta): Promise<void> {
  await mkdir(getAvatarsDir(), { recursive: true });
  await writeFile(metaPath(meta.id), JSON.stringify(meta, null, 2), 'utf8');
}

/** Прочитать превью как data URL (или null, если файла нет). */
async function readThumbnail(id: string): Promise<string | null> {
  try {
    const buf = await readFile(pngPath(id));
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// Промис сида: чтения каталога (list/getSelected/getFile) ждут его, чтобы на
// ПЕРВОМ запуске renderer не увидел полупустую папку (Home грузит выбранный
// аватар сразу на старте, параллельно с fire-and-forget сидом из main/index).
let seedPromise: Promise<void> | null = null;

function ensureSeeded(): Promise<void> {
  return seedPromise ?? Promise.resolve();
}

/**
 * Сид дефолтных аватаров в workspace/avatars. Идемпотентен ПО ID: каждый дефолт
 * сидится один раз и запоминается в seededAvatarIds — удалённый пользователем
 * дефолт не возвращается, а новый дефолт, появившийся в обновлении приложения,
 * доезжает и до старых установок (прежний булев флаг на это не умел). Готовое
 * превью (`thumbnail` дефолта) копируется вместе с моделью; нет его или копия не
 * удалась — renderer сгенерирует лениво при первом показе каталога. Заодно
 * выставляет selectedAvatarId, если он ещё не задан либо остался на прежнем
 * дефолте (LEGACY_DEFAULT_IDS) — только в момент первого сида нового дефолта.
 * Зовётся один раз на старте приложения.
 */
export function seedDefaultAvatars(): Promise<void> {
  // Ошибку сида гасим внутри: ensureSeeded никогда не должен «застрять» на
  // reject'е, иначе все чтения каталога зависнут/упадут навсегда.
  if (!seedPromise) {
    seedPromise = runSeed().catch((e) => {
      console.error('[avatars] runSeed failed:', e);
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const seeded = new Set(store.get('seededAvatarIds') ?? []);
  const pending = DEFAULT_AVATARS.filter((def) => !seeded.has(def.id));
  if (pending.length === 0) return;
  await mkdir(getAvatarsDir(), { recursive: true });

  const now = new Date().toISOString();
  const resourcesDir = join(getBundledResourcesDir(), 'avatars');
  for (const def of pending) {
    const src = join(resourcesDir, def.file);
    if (!(await fileExists(src))) {
      // Не помечаем засиженным — следующий запуск попробует снова.
      console.warn('[avatars] default avatar missing from resources:', src);
      continue;
    }
    // Превью — до меты и независимо от неё: прерванный сид (мета есть, PNG нет)
    // дозальёт его на следующем запуске. Сбой копирования сид не валит — карточка
    // получит превью ленивой генерацией renderer'а.
    if (def.thumbnail && !(await fileExists(pngPath(def.id)))) {
      try {
        await copyFile(join(resourcesDir, def.thumbnail), pngPath(def.id));
      } catch (err) {
        console.warn('[avatars] default avatar thumbnail not copied:', def.id, err);
      }
    }
    // Копируем .vrm и пишем мету только если её ещё нет (на случай частичного сида).
    // Байты читаем в память (а не copyFile): из них же извлекается лицензия —
    // один раз за жизнь установки, десятки МБ на старте терпимы.
    if (!(await fileExists(metaPath(def.id)))) {
      const bytes = await readFile(src);
      await writeFile(vrmPath(def.id), bytes);
      await writeMeta({
        id: def.id,
        name: def.name,
        builtin: true,
        createdAt: now,
        license: extractAvatarLicense(bytes, def.name),
        // Кураторских полей у дефолта нет (записи в манифесте витрины нет) —
        // UI возьмёт license.author / license.contact из самого файла.
        author: null,
        authorUrl: null,
      });
    }
    seeded.add(def.id);
  }

  // Выбор: первый запуск (ключа нет) либо прежний дефолт, на котором выбор так и
  // остался «по умолчанию», — переключаем на новый дефолт ровно в момент его
  // первого сида. Осознанный пользовательский выбор (любой другой id) не трогаем.
  const selected = store.get('selectedAvatarId');
  const defaultJustSeeded =
    pending.some((d) => d.id === DEFAULT_SELECTED_ID) && seeded.has(DEFAULT_SELECTED_ID);
  if (!selected || (defaultJustSeeded && LEGACY_DEFAULT_IDS.includes(selected))) {
    store.set('selectedAvatarId', DEFAULT_SELECTED_ID);
  }
  store.set('seededAvatarIds', [...seeded]);
}

/**
 * Список аватаров (мета + превью), отсортированный: дефолты сверху, далее по
 * дате создания (свежие выше). В workspace читает только .json и .png.
 */
export async function listAvatars(): Promise<AvatarSummary[]> {
  await ensureSeeded();
  let entries: string[];
  try {
    entries = await readdir(getAvatarsDir());
  } catch {
    return []; // папки ещё нет — аватаров нет
  }
  const ids = entries
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length));
  const usage = avatarUsageInOtherProfiles();
  const summaries = await Promise.all(
    ids.map(async (id): Promise<AvatarSummary | null> => {
      const meta = await readMeta(id);
      if (!meta) return null;
      return toSummary(meta, await readThumbnail(id), usage.get(id));
    }),
  );
  // Сначала показываем аватары в порядке DEFAULT_AVATARS по их ID.
  // Остальные сортируем по признаку builtin, затем от новых к старым.
  return summaries
    .filter((s): s is AvatarSummary => s !== null)
    .sort((a, b) => {
      const rankDiff = defaultRank(a.id) - defaultRank(b.id);
      if (rankDiff !== 0) return rankDiff;
      if (a.builtin !== b.builtin) return a.builtin ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
}

/** Импортировать загруженный пользователем аватар. Возвращает саммари новой карточки. */
export async function importAvatar(payload: ImportAvatarPayload): Promise<AvatarSummary> {
  await mkdir(getAvatarsDir(), { recursive: true });
  const id = randomUUID();
  const now = new Date().toISOString();
  const name = payload.name.trim() || 'Untitled avatar';

  await writeFile(vrmPath(id), payload.vrm);
  if (payload.thumbnail) await writeThumbnailFromDataUrl(id, payload.thumbnail);
  const meta: AvatarMeta = {
    id,
    name,
    builtin: false,
    createdAt: now,
    // Лицензия — из байтов; кураторских полей у импорта нет (некому курировать).
    license: extractAvatarLicense(payload.vrm, name),
    author: null,
    authorUrl: null,
  };
  await writeMeta(meta);
  return toSummary(meta, await readThumbnail(id));
}

/** Записать превью из data URL (`data:image/png;base64,...`). */
async function writeThumbnailFromDataUrl(id: string, dataUrl: string): Promise<void> {
  const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  await mkdir(getAvatarsDir(), { recursive: true });
  await writeFile(pngPath(id), Buffer.from(base64, 'base64'));
}

/** Сохранить лениво сгенерированное превью (renderer для аватаров без .png). */
export async function setAvatarThumbnail(id: string, dataUrl: string): Promise<void> {
  if (!(await fileExists(metaPath(id)))) return; // нет такого аватара — игнор
  await writeThumbnailFromDataUrl(id, dataUrl);
}

/** Байты .vrm для загрузки в three.js (renderer оборачивает в File). */
export async function getAvatarFile(id: string): Promise<Uint8Array> {
  await ensureSeeded();
  return readFile(vrmPath(id));
}

/** Удалить аватар (все три файла; отсутствующие игнорируем). Если он был выбран — переключаемся на фолбэк. */
export async function deleteAvatar(id: string): Promise<void> {
  // Дефолтный аватар неудаляем (renderer кнопку прячет; это backstop границы).
  if (id === PROTECTED_AVATAR_ID) {
    throw new Error('The default avatar cannot be deleted');
  }
  // Выбранный в другом профиле — тоже (renderer показывает, где он выбран).
  const usedIn = avatarUsageInOtherProfiles().get(id);
  if (usedIn) throw new Error(`The avatar is selected in other profiles: ${usedIn.join(', ')}`);
  await Promise.all([
    unlink(vrmPath(id)).catch(() => undefined),
    unlink(pngPath(id)).catch(() => undefined),
    unlink(metaPath(id)).catch(() => undefined),
  ]);
  if (store.get('selectedAvatarId') === id) {
    await resolveSelectedAvatarId(); // выберет первый доступный
  }
}

/**
 * Превью аватара профиля по его сохранённому выбору (переключатель профилей).
 * Выбора нет или аватар удалён — превью дефолтного: на него же упадёт
 * resolveSelectedAvatarId, когда профиль станет активным (дефолт неудаляем и стоит первым).
 */
export async function avatarThumbnailFor(selectedId: string | undefined): Promise<string | null> {
  await ensureSeeded();
  const id =
    selectedId && (await fileExists(metaPath(selectedId))) ? selectedId : DEFAULT_SELECTED_ID;
  return readThumbnail(id);
}

/** Выбрать аватар (persist). Молча игнорирует несуществующий id. */
export async function selectAvatar(id: string): Promise<void> {
  if (!(await fileExists(metaPath(id)))) return;
  store.set('selectedAvatarId', id);
}

/**
 * Id выбранного аватара с фолбэком: если сохранённый id отсутствует/удалён —
 * берём первый доступный (дефолты сверху), сохраняем его и возвращаем. Может
 * вернуть null, если каталог пуст.
 */
export async function resolveSelectedAvatarId(): Promise<string | null> {
  await ensureSeeded();
  const saved = store.get('selectedAvatarId');
  if (saved && (await fileExists(metaPath(saved)))) return saved;

  const all = await listAvatars();
  const fallback = all[0]?.id ?? null;
  if (fallback) {
    store.set('selectedAvatarId', fallback);
  } else {
    store.delete('selectedAvatarId');
  }
  return fallback;
}

// ============================================
// Маркетплейс (удалённый каталог)
// ============================================
// Витрина для скачивания: вся сеть в main (см. ./marketplace). Превью тянем как
// data URL, чтобы renderer показал сетку без правок CSP. Тяжёлый .vrm качается
// только по кнопке Download. Скачанный аватар становится обычным локальным —
// пишется в workspace/avatars под тем же id, что в манифесте (с `builtin: false`),
// после чего появляется в каталоге «Added» (UI) и доступен к выбору.

/**
 * Элемент витрины маркетплейса (мета + inline-превью). Лицензия и автор — из
 * манифеста, чтобы Explore-карточка несла их ещё до скачивания;
 * `source`/`checkedAt` манифеста в renderer не уезжают (запись должной
 * осмотрительности куратора, UI их не показывает).
 */
export interface MarketplaceItem {
  id: string;
  name: string;
  thumbnail: string | null;
  license: AvatarLicense | null;
  author: string | null;
  authorUrl: string | null;
}

/** Кураторская строка манифеста: непустая строка либо null. */
function curated(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Список доступных к скачиванию аватаров (с превью как data URL). */
export async function listMarketplace(): Promise<MarketplaceItem[]> {
  const entries = await fetchManifest();
  return Promise.all(
    entries.map(async (entry): Promise<MarketplaceItem> => {
      let thumbnail: string | null = null;
      try {
        const bytes = await fetchBytes(resolveAssetUrl(entry.thumbnail));
        thumbnail = `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
      } catch (err) {
        console.error('[avatars] marketplace thumbnail failed to load:', entry.id, err);
      }
      return {
        id: entry.id,
        name: entry.name,
        thumbnail,
        // Манифест приходит по сети — форму блока не доказываем типом, чистим.
        license: sanitizeLicense(entry.license),
        author: curated(entry.author),
        authorUrl: curated(entry.authorUrl),
      };
    }),
  );
}

/**
 * Скачать аватар из маркетплейса в workspace/avatars и вернуть саммари новой
 * карточки. id берётся из манифеста (стабильный слаг) — повторное скачивание
 * перезапишет те же файлы. Имя — из манифеста. Манифест перечитываем здесь сами
 * (не доверяем URL от renderer): ищем запись по id.
 */
export async function downloadMarketplaceAvatar(id: string): Promise<AvatarSummary> {
  const entries = await fetchManifest();
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`Marketplace avatar not found: ${id}`);

  await mkdir(getAvatarsDir(), { recursive: true });
  const now = new Date().toISOString();

  const vrmBytes = await fetchBytes(resolveAssetUrl(entry.vrm));
  await writeFile(vrmPath(id), vrmBytes);

  // Превью с сервера — если не скачалось, renderer догенерит лениво (как у дефолтов).
  try {
    const pngBytes = await fetchBytes(resolveAssetUrl(entry.thumbnail));
    await writeFile(pngPath(id), pngBytes);
  } catch (err) {
    console.error(
      '[avatars] marketplace thumbnail download failed (will be generated lazily):',
      id,
      err,
    );
  }

  const meta: AvatarMeta = {
    id,
    name: entry.name,
    builtin: false,
    createdAt: now,
    // Лицензию перечитываем из ПОЛУЧЕННЫХ байтов, а не берём из манифеста:
    // манифест и содержимое файла не должны разъезжаться (блок в манифесте —
    // тот же экстрактор, руками не правится). Кураторские author/authorUrl —
    // единственное, что из байтов не выводится, поэтому копируются: иначе
    // скачанная модель в Added теряла бы ссылку на автора (credit) и его имя.
    license: extractAvatarLicense(vrmBytes, entry.name),
    author: curated(entry.author),
    authorUrl: curated(entry.authorUrl),
  };
  await writeMeta(meta);
  return toSummary(meta, await readThumbnail(id));
}
