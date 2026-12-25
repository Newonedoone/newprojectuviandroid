// ============================================
// Перенос установки «до профилей»
// ============================================
// До появления профилей документы, история и все настройки лежали в корне
// workspace. При первом запуске ensureProfiles создаёт профиль по умолчанию
// и переносит в него старые данные. Перед миграцией полезна резервная копия,
// поскольку операция затрагивает несколько файлов.

import Store from 'electron-store';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { getSkillsDir, getWorkspaceDir } from '../paths';
import { PROFILE_SETTING_KEYS, profileSettingsAt, type ProfileSettings } from '../store';

// Что переезжает из корня workspace в папку профиля.
const MOVED_ENTRIES = ['AGENTS.md', 'USER.md', 'MEMORY.md', 'sessions'];

/**
 * Перенести данные старой установки в папку профиля. false — переносить нечего:
 * в старых установках AGENTS.md в корне создавался на каждом старте, так что его отсутствие и
 * есть признак чистой установки.
 */
export function migrateLegacyWorkspace(profileDir: string): boolean {
  const workspace = getWorkspaceDir();
  if (!existsSync(join(workspace, 'AGENTS.md'))) return false;

  for (const name of MOVED_ENTRIES) {
    const from = join(workspace, name);
    if (existsSync(from)) renameSync(from, join(profileDir, name));
  }

  // Профильные ключи общего config.json → config.json профиля.
  const root = new Store<Record<string, unknown>>({ cwd: workspace });
  const values: Record<string, unknown> = {};
  for (const key of PROFILE_SETTING_KEYS) {
    if (root.has(key)) values[key] = root.get(key);
  }
  values.skillsEnabled = legacySkillFlags(root.get('skillsEnabled'));
  values.connectorsEnabled = takeLegacyConnectorFlags(workspace);
  profileSettingsAt(profileDir).set(values as Partial<ProfileSettings>);
  for (const key of PROFILE_SETTING_KEYS) root.delete(key);
  return true;
}

/**
 * В старой схеме skillsEnabled отсутствие записи означало
 * «включён». Сохраняем явный флаг для каждого навыка, иначе он отключится.
 */
function legacySkillFlags(legacy: unknown): Record<string, boolean> {
  const map = (legacy && typeof legacy === 'object' ? legacy : {}) as Record<string, unknown>;
  let ids: string[] = [];
  try {
    ids = readdirSync(getSkillsDir(), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name);
  } catch {
    // папки скиллов нет — флагов нет
  }
  return Object.fromEntries(ids.map((id) => [id, map[id] !== false]));
}

/**
 * В старом формате флаг `enabled` жил в записи
 * коннектора в mcp.json. При отсутствии поля он был включён. Переносим флаги в профиль
 * и убираем поле из записей.
 */
function takeLegacyConnectorFlags(workspace: string): Record<string, boolean> {
  const mcp = new Store<{ connectors?: Record<string, unknown>[] }>({
    name: 'mcp',
    cwd: workspace,
  });
  const connectors = mcp.get('connectors') ?? [];
  const flags = Object.fromEntries(connectors.map((c) => [String(c.id), c.enabled !== false]));
  if (connectors.length > 0) {
    for (const c of connectors) delete c.enabled;
    mcp.set('connectors', connectors);
  }
  return flags;
}
