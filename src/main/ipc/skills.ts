import { ipcMain } from 'electron';
import {
  listSkills,
  getSkill,
  createSkill,
  updateSkill,
  deleteSkill,
  disableSkillInOtherProfiles,
  setSkillEnabled,
  importSkill,
  listSkillsMarketplace,
  downloadMarketplaceSkill,
  MAX_SKILL_ARCHIVE_BYTES,
  MAX_SKILL_MD_BYTES,
  type ImportSkillPayload,
  type SkillSummary,
} from '../skills';
import { isValidSkillName, SKILL_DESCRIPTION_MAX } from '../skills/frontmatter';

// IPC каталога скиллов (стандарт Agent Skills). main владеет файлами в
// workspace/skills/, renderer работает с ними только отсюда. Соглашение
// `domain:action`, вход валидируется на границе. Мутаторы возвращают свежий
// список SkillSummary[] (паттерн mcp/connectors — стор кладёт список целиком).
// После мутаций renderer сам дёргает `agent:refreshContext` (Discovery-блок
// промпта зависит от каталога) — как после Save на Character-странице.

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isSkillId(value: unknown): value is string {
  return isValidSkillName(value);
}

interface EditorFields {
  name: string;
  description: string;
  body: string;
}

// Поля редактора (create/update): Название/Описание обязательны, тело может быть пустым.
function isEditorFields(value: unknown): value is EditorFields {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    isNonEmptyString(v.name) &&
    isNonEmptyString(v.description) &&
    v.description.length <= SKILL_DESCRIPTION_MAX &&
    typeof v.body === 'string'
  );
}

function isImportPayload(value: unknown): value is ImportSkillPayload & {
  bytes: Uint8Array | ArrayBuffer;
} {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'zip' && v.kind !== 'md') return false;
  // Байты приходят через структурный клон как Uint8Array (или ArrayBuffer).
  if (!(v.bytes instanceof Uint8Array) && !(v.bytes instanceof ArrayBuffer)) return false;
  if (v.name != null && typeof v.name !== 'string') return false;
  if (v.description != null && typeof v.description !== 'string') return false;
  return true;
}

export function registerSkillsHandlers(): void {
  ipcMain.handle('skills:list', () => listSkills());

  ipcMain.handle('skills:get', async (_event, id: unknown) => {
    if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
    const details = await getSkill(id);
    if (!details) throw new Error(`Skill "${id}" not found`);
    return details;
  });

  ipcMain.handle('skills:create', async (_event, fields: unknown): Promise<SkillSummary[]> => {
    if (!isEditorFields(fields)) return Promise.reject(new Error('Invalid skill fields'));
    await createSkill(fields);
    return listSkills();
  });

  ipcMain.handle(
    'skills:update',
    async (_event, id: unknown, fields: unknown): Promise<SkillSummary[]> => {
      if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
      if (!isEditorFields(fields)) return Promise.reject(new Error('Invalid skill fields'));
      await updateSkill(id, {
        displayName: fields.name,
        description: fields.description,
        body: fields.body,
      });
      return listSkills();
    },
  );

  ipcMain.handle('skills:delete', async (_event, id: unknown): Promise<SkillSummary[]> => {
    if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
    await deleteSkill(id);
    return listSkills();
  });

  // Выключить скилл в других профилях — после этого его можно удалить.
  ipcMain.handle(
    'skills:disableInOtherProfiles',
    async (_event, id: unknown): Promise<SkillSummary[]> => {
      if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
      await disableSkillInOtherProfiles(id);
      return listSkills();
    },
  );

  ipcMain.handle(
    'skills:setEnabled',
    async (_event, id: unknown, enabled: unknown): Promise<SkillSummary[]> => {
      if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
      if (typeof enabled !== 'boolean') return Promise.reject(new Error('enabled must be boolean'));
      await setSkillEnabled(id, enabled);
      return listSkills();
    },
  );

  ipcMain.handle('skills:import', async (_event, payload: unknown): Promise<SkillSummary[]> => {
    if (!isImportPayload(payload)) return Promise.reject(new Error('Invalid import payload'));
    const bytes =
      payload.bytes instanceof ArrayBuffer ? new Uint8Array(payload.bytes) : payload.bytes;
    const cap = payload.kind === 'zip' ? MAX_SKILL_ARCHIVE_BYTES : MAX_SKILL_MD_BYTES;
    if (bytes.byteLength > cap) return Promise.reject(new Error('File is too large'));
    await importSkill({
      kind: payload.kind,
      bytes,
      name: payload.name,
      description: payload.description,
    });
    return listSkills();
  });

  // Маркетплейс (удалённый каталог, сеть — в main).
  ipcMain.handle('skills:marketplaceList', () => listSkillsMarketplace());

  ipcMain.handle('skills:download', async (_event, id: unknown): Promise<SkillSummary[]> => {
    if (!isSkillId(id)) return Promise.reject(new Error('Invalid skill id'));
    await downloadMarketplaceSkill(id);
    return listSkills();
  });
}
