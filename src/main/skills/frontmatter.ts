// ============================================
// SKILL.md — frontmatter (стандарт Agent Skills)
// ============================================
// Чистые утилиты парса/валидации/сериализации SKILL.md по спеке agentskills.io
// с YAML-frontmatter между разделителями `---`. Обязательны
// `name` (слаг 1–64, [a-z0-9-], без ведущих/хвостовых/двойных дефисов, равен имени
// папки скилла) и `description` (1–1024); опциональные `license`/`compatibility`/
// `metadata` (map строка→строка)/`allowed-tools` (experimental — игнорируем, но
// сохраняем при пересериализации). Человекочитаемое название храним в
// `metadata.displayName` — спека разрешает произвольные ключи metadata.
//
// Модуль без ФС и Electron — только текст. Терпимость парсера: BOM, CRLF,
// `---` внутри тела (режем по ПЕРВОМУ разделителю после открывающего).

import { load as yamlLoad, dump as yamlDump } from 'js-yaml';
import anyAscii from 'any-ascii';

/** Слаг имени скилла по спеке: [a-z0-9] с одиночными дефисами внутри. */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;

/** Валидный id/имя скилла (id = имя папки = frontmatter name). */
export function isValidSkillName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= SKILL_NAME_MAX &&
    SKILL_NAME_RE.test(value)
  );
}

/** Результат парса SKILL.md: сырые поля frontmatter + тело после него. */
export interface ParsedSkillMd {
  /** Все поля frontmatter как есть — неизвестные сохраняются при пересериализации. */
  data: Record<string, unknown>;
  /** Markdown-тело после закрывающего `---` (без ведущего перевода строки). */
  body: string;
}

/** Проверенные обязательные поля frontmatter (+ наше displayName из metadata). */
export interface SkillFrontmatter {
  name: string;
  description: string;
  displayName: string | null;
}

export type FrontmatterCheck = { ok: true; value: SkillFrontmatter } | { ok: false; error: string };

/**
 * Распарсить SKILL.md. Возвращает null, если файл не начинается с frontmatter
 * или YAML не парсится/не является объектом — решать, что с этим делать
 * (пропустить/синтезировать/ошибка), должен вызывающий.
 */
export function parseSkillMd(raw: string): ParsedSkillMd | null {
  const text = raw.replace(/^\uFEFF/, ''); // срез BOM
  const lines = text.split('\n');
  if (lines.length === 0 || lines[0].trimEnd() !== '---') return null;

  // Закрывающий разделитель — ПЕРВАЯ строка `---` после открывающего (`---` в
  // markdown-теле дальше по файлу нас уже не касается).
  let closeIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === '---') {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex === -1) return null;

  let data: unknown;
  try {
    data = yamlLoad(lines.slice(1, closeIndex).join('\n'));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;

  const body = lines
    .slice(closeIndex + 1)
    .join('\n')
    .replace(/^\r?\n/, '');
  return { data: data as Record<string, unknown>, body };
}

/** Достать `metadata.displayName`, если он есть и является непустой строкой. */
export function readDisplayName(data: Record<string, unknown>): string | null {
  const metadata = data.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const displayName = (metadata as Record<string, unknown>).displayName;
  return typeof displayName === 'string' && displayName.trim() ? displayName.trim() : null;
}

/** Проверить обязательные поля frontmatter по спеке. Сообщения — английские (уходят в UI). */
export function validateFrontmatter(data: Record<string, unknown>): FrontmatterCheck {
  const name = data.name;
  if (typeof name !== 'string' || !name) {
    return { ok: false, error: 'SKILL.md frontmatter is missing the required "name" field' };
  }
  if (!isValidSkillName(name)) {
    return {
      ok: false,
      error: `Invalid skill name "${name}": use 1-64 lowercase letters, digits and single hyphens`,
    };
  }
  const description = data.description;
  if (typeof description !== 'string' || !description.trim()) {
    return { ok: false, error: 'SKILL.md frontmatter is missing the required "description" field' };
  }
  if (description.length > SKILL_DESCRIPTION_MAX) {
    return {
      ok: false,
      error: `Skill description is too long (max ${SKILL_DESCRIPTION_MAX} characters)`,
    };
  }
  return {
    ok: true,
    value: { name, description: description.trim(), displayName: readDisplayName(data) },
  };
}

/**
 * Собрать SKILL.md обратно: frontmatter из `data` (включая неизвестные поля) + тело.
 * lineWidth: -1 — не переносить длинные description (диффы файла предсказуемее).
 */
export function serializeSkillMd(data: Record<string, unknown>, body: string): string {
  const yamlText = yamlDump(data, { lineWidth: -1, noRefs: true });
  const trimmedBody = body.replace(/\s+$/, '');
  return `---\n${yamlText}---\n${trimmedBody ? `\n${trimmedBody}\n` : ''}`;
}

/**
 * Слаг для имени папки/`name` из человекочитаемого названия: any-ascii (та же
 * свёртка, что в wake-word — кириллица и прочие скрипты романизируются
 * детерминированно) → lowercase → всё не-[a-z0-9] в дефис → схлопнуть/срезать
 * дефисы → обрезать до 64. Возвращает null, если после свёртки ничего не
 * осталось (эмодзи/пунктуация) — вызывающий обязан отдать внятную ошибку.
 */
export function slugifyName(human: string): string | null {
  const slug = anyAscii(human.normalize('NFKC'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/--+/g, '-')
    .slice(0, SKILL_NAME_MAX)
    .replace(/-+$/, '');
  return isValidSkillName(slug) ? slug : null;
}
