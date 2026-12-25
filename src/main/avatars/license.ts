// ============================================
// Лицензия VRM-модели — экстрактор
// ============================================
// Читает мету из JSON-чанка glb БЕЗ three.js (12 байт заголовка → длина чанка →
// сам чанк) и нормализует оба поколения VRM — 0.x (`extensions.VRM.meta`) и
// 1.0 (`extensions.VRMC_vrm.meta`) — в единую форму AvatarLicense. Дальше весь
// код (мета каталога `<id>.json`, манифест витрины, модалка в renderer) работает
// только с ней. Живёт в main: файлами владеет main, а привязывать лицензию к
// ленивой генерации превью в renderer (где модель и так грузится) осознанно не
// стали — превью может так и не сгенериться, а лицензия нужна всегда.
//
// Принципы:
// - всё, что не разобралось, — 'unknown', а не выдуманный дефолт;
// - `title`/`author`/`contact` — дословно как в файле (это запись происхождения,
//   ценность — в буквальном совпадении с любым VRM-вьюером и страницей на Hub);
//   пустые строки → null (VRoid Studio пишет "" вместо отсутствия поля);
// - ошибка разбора (не glb, битый JSON, обрезанный файл) наружу не летит:
//   extractAvatarLicense отдаёт null + warn в лог, импорт/сид/скачивание
//   продолжаются. Модель без VRM-меты — тоже null, без warn.
//
// Модуль без electron/node-импортов: его можно прогнать голым Node по паку
// моделей. Сверяем результат с полями license манифеста витрины.

export type LicenseSpecVersion = '0.x' | '1.0';
export type LicensePermission = 'allow' | 'disallow' | 'unknown';
export type LicenseCredit = 'required' | 'unnecessary' | 'unknown';
export type LicenseCommercial = 'allow' | 'personalOnly' | 'disallow' | 'unknown';

/** Нормализованный блок лицензии — единая форма для VRM 0.x и 1.0. */
export interface AvatarLicense {
  /** Поколение VRM — по расширению в файле. */
  specVersion: LicenseSpecVersion;
  /** Название модели из файла (0.x `meta.title`, 1.0 `meta.name`). В UI не рендерится. */
  title: string | null;
  /** Автор из файла (0.x `meta.author`, 1.0 `meta.authors[]` через запятую). */
  author: string | null;
  /** Контакт автора (`contactInformation`) — не обязательно URL. */
  contact: string | null;
  /** Полные условия: 0.x `otherLicenseUrl ?? otherPermissionUrl`, 1.0 `otherLicenseUrl ?? licenseUrl`. */
  licenseUrl: string | null;
  redistribution: LicensePermission;
  modification: LicensePermission;
  credit: LicenseCredit;
  commercial: LicenseCommercial;
}

const PERMISSIONS: readonly LicensePermission[] = ['allow', 'disallow', 'unknown'];
const CREDITS: readonly LicenseCredit[] = ['required', 'unnecessary', 'unknown'];
const COMMERCIALS: readonly LicenseCommercial[] = ['allow', 'personalOnly', 'disallow', 'unknown'];

// ---------- glb ----------

const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian
const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON' little-endian
const GLB_HEADER_LENGTH = 12;
const GLB_CHUNK_HEADER_LENGTH = 8;
export const GLB_JSON_OFFSET = GLB_HEADER_LENGTH + GLB_CHUNK_HEADER_LENGTH;

/** Конец JSON-чанка по заголовку. Бинарные данные модели для лицензии не нужны. */
export function glbJsonEnd(bytes: Uint8Array): number {
  if (bytes.byteLength < GLB_JSON_OFFSET) throw new Error('File too short to be a glb');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('Not a glb file (bad magic)');
  if (view.getUint32(GLB_HEADER_LENGTH + 4, true) !== GLB_CHUNK_JSON) {
    throw new Error('First glb chunk is not JSON');
  }
  return GLB_JSON_OFFSET + view.getUint32(GLB_HEADER_LENGTH, true);
}

/**
 * JSON-чанк glb как объект. Бросает на не-glb/обрезанном файле/битом JSON.
 * Принимает любой Uint8Array (в т.ч. Node Buffer с byteOffset в пуле).
 */
export function readGlbJson(bytes: Uint8Array): unknown {
  const end = glbJsonEnd(bytes);
  if (end > bytes.byteLength) throw new Error('glb JSON chunk is truncated');
  // Чанк добит пробелами до кратности 4 — JSON.parse хвостовые пробелы терпит.
  const text = new TextDecoder('utf-8').decode(bytes.subarray(GLB_JSON_OFFSET, end));
  return JSON.parse(text);
}

// ---------- нормализация ----------

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Строка из меты: обрезанная, пустая → null. */
function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** `Allow`/`Disallow` (0.x флаги) и `allow`/`disallow` (параметры URL). */
function permission(value: unknown): LicensePermission {
  if (typeof value !== 'string') return 'unknown';
  const v = value.toLowerCase();
  return v === 'allow' ? 'allow' : v === 'disallow' ? 'disallow' : 'unknown';
}

/** Параметры лицензионного URL VRoid Hub (или любого URL с query), null если это не URL. */
function urlParams(url: string | null): URLSearchParams | null {
  if (!url) return null;
  try {
    return new URL(url).searchParams;
  } catch {
    return null;
  }
}

/**
 * Коммерция из параметров URL VRoid Hub: `corporate_commercial_use=allow` → allow;
 * иначе `personal_commercial_use=profit` → personalOnly; иначе (хоть один из
 * параметров есть) → disallow; параметров нет → unknown.
 */
function commercialFromParams(params: URLSearchParams | null): LicenseCommercial {
  if (!params) return 'unknown';
  const corporate = params.get('corporate_commercial_use');
  const personal = params.get('personal_commercial_use');
  if (corporate === null && personal === null) return 'unknown';
  if (corporate === 'allow') return 'allow';
  if (personal === 'profit') return 'personalOnly';
  return 'disallow';
}

/**
 * VRM 0.x. Стандартную лицензию определяем по `licenseName` — у модели
 * может не быть URL. Для `Other` и неизвестных значений читаем параметры
 * лицензионного URL. Коммерция вне `Other` — из флага
 * `commercialUssageName` (NC перебивает в disallow), для
 * `Other` — из URL с фолбэком на тот же флаг, если параметров в URL нет.
 */
function normalizeVrm0(meta: Dict): AvatarLicense {
  const licenseName = str(meta.licenseName);
  const licenseUrl = str(meta.otherLicenseUrl) ?? str(meta.otherPermissionUrl);
  const flagCommercial: LicenseCommercial = permission(meta.commercialUssageName);

  let redistribution: LicensePermission = 'unknown';
  let modification: LicensePermission = 'unknown';
  let credit: LicenseCredit = 'unknown';
  let commercial: LicenseCommercial = flagCommercial;

  if (licenseName === 'Redistribution_Prohibited') {
    redistribution = 'disallow';
    // Про переделку и кредит флаг ничего не говорит — unknown.
  } else if (licenseName === 'CC0') {
    redistribution = 'allow';
    modification = 'allow';
    credit = 'unnecessary';
  } else if (licenseName?.startsWith('CC_BY')) {
    // CC_BY / CC_BY_SA / CC_BY_ND / CC_BY_NC / CC_BY_NC_SA / CC_BY_NC_ND
    redistribution = 'allow';
    modification = licenseName.endsWith('_ND') ? 'disallow' : 'allow';
    credit = 'required';
    if (licenseName.includes('_NC')) commercial = 'disallow';
  } else {
    // `Other`, пусто либо неизвестное значение — параметры лицензионного URL.
    const params = urlParams(licenseUrl);
    redistribution = permission(params?.get('redistribution'));
    modification = permission(params?.get('modification'));
    const creditParam = params?.get('credit');
    credit =
      creditParam === 'necessary'
        ? 'required'
        : creditParam === 'unnecessary'
          ? 'unnecessary'
          : 'unknown';
    const urlCommercial = commercialFromParams(params);
    if (urlCommercial !== 'unknown') commercial = urlCommercial;
  }

  return {
    specVersion: '0.x',
    title: str(meta.title),
    author: str(meta.author),
    contact: str(meta.contactInformation),
    licenseUrl,
    redistribution,
    modification,
    credit,
    commercial,
  };
}

/**
 * VRM 1.0 — оси лежат в мете напрямую. `licenseUrl` у 1.0 фиксирован спекой
 * (`https://vrm.dev/licenses/1.0/`), условия автора — в `otherLicenseUrl`,
 * поэтому «полные условия» = `otherLicenseUrl ?? licenseUrl`.
 */
function normalizeVrm1(meta: Dict): AvatarLicense {
  const authors = Array.isArray(meta.authors)
    ? meta.authors.map(str).filter((a): a is string => a !== null)
    : [];
  const modification = meta.modification;
  const credit = meta.creditNotation;
  const commercial = meta.commercialUsage;
  return {
    specVersion: '1.0',
    title: str(meta.name),
    author: authors.length > 0 ? authors.join(', ') : null,
    contact: str(meta.contactInformation),
    licenseUrl: str(meta.otherLicenseUrl) ?? str(meta.licenseUrl),
    redistribution:
      typeof meta.allowRedistribution === 'boolean'
        ? meta.allowRedistribution
          ? 'allow'
          : 'disallow'
        : 'unknown',
    modification:
      modification === 'prohibited'
        ? 'disallow'
        : modification === 'allowModification' || modification === 'allowModificationRedistribution'
          ? 'allow'
          : 'unknown',
    credit:
      credit === 'required' ? 'required' : credit === 'unnecessary' ? 'unnecessary' : 'unknown',
    commercial:
      commercial === 'corporation'
        ? 'allow'
        : commercial === 'personalProfit'
          ? 'personalOnly'
          : commercial === 'personalNonProfit'
            ? 'disallow'
            : 'unknown',
  };
}

/**
 * Лицензия из уже распарсенного JSON glb. null — VRM-меты нет (обычный glb или
 * неизвестное расширение). Бросает не будет: на кривой форме меты оси уйдут в
 * unknown.
 */
export function licenseFromGltfJson(json: unknown): AvatarLicense | null {
  if (!isDict(json) || !isDict(json.extensions)) return null;
  const vrm1 = json.extensions.VRMC_vrm;
  if (isDict(vrm1) && isDict(vrm1.meta)) return normalizeVrm1(vrm1.meta);
  const vrm0 = json.extensions.VRM;
  if (isDict(vrm0) && isDict(vrm0.meta)) return normalizeVrm0(vrm0.meta);
  return null;
}

/**
 * Лицензия из байтов .vrm. Бросает на не-glb / обрезанном файле / битом JSON —
 * для вызывающего кода, которому важна причина (курирование). В приложении
 * используйте extractAvatarLicense.
 */
export function parseAvatarLicense(bytes: Uint8Array): AvatarLicense | null {
  return licenseFromGltfJson(readGlbJson(bytes));
}

/**
 * Безопасная обёртка для импорта/сида/скачивания: любая ошибка разбора → null +
 * warn в лог (label — имя/id аватара для лога). Каталог на битой мете не ломается.
 */
export function extractAvatarLicense(bytes: Uint8Array, label: string): AvatarLicense | null {
  try {
    return parseAvatarLicense(bytes);
  } catch (err) {
    console.warn('[avatars] license extraction failed:', label, err);
    return null;
  }
}

/**
 * Привести внешнюю запись (блок `license` манифеста витрины) к AvatarLicense:
 * не объект / незнакомый specVersion → null, неизвестные значения осей → unknown,
 * строки — через ту же нормализацию, что у файла. Защита границы: манифест
 * приходит по сети, его форму не доказываем типом.
 */
export function sanitizeLicense(value: unknown): AvatarLicense | null {
  if (!isDict(value)) return null;
  const specVersion = value.specVersion;
  if (specVersion !== '0.x' && specVersion !== '1.0') return null;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  return {
    specVersion,
    title: str(value.title),
    author: str(value.author),
    contact: str(value.contact),
    licenseUrl: str(value.licenseUrl),
    redistribution: pick(value.redistribution, PERMISSIONS, 'unknown'),
    modification: pick(value.modification, PERMISSIONS, 'unknown'),
    credit: pick(value.credit, CREDITS, 'unknown'),
    commercial: pick(value.commercial, COMMERCIALS, 'unknown'),
  };
}
