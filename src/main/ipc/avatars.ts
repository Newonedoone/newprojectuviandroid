import { ipcMain } from 'electron';
import {
  listAvatars,
  importAvatar,
  getAvatarFile,
  setAvatarThumbnail,
  selectAvatar,
  deleteAvatar,
  resolveSelectedAvatarId,
  listMarketplace,
  downloadMarketplaceAvatar,
  type ImportAvatarPayload,
} from '../avatars';

// IPC каталога VRM-аватаров. main владеет файлами в workspace/avatars/, renderer
// работает с ними только отсюда. Соглашение `domain:action`. Вход валидируется на
// границе. Внимание: домен `avatars:` (каталог) ОТДЕЛЬНЫЙ от `avatar:` (transform
// положения модели на Home, src/main/ipc/avatar.ts) — не путать.

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isImportPayload(value: unknown): value is ImportAvatarPayload {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.name !== 'string') return false;
  // Байты приходят через структурный клон как Uint8Array (или ArrayBuffer).
  if (!(v.vrm instanceof Uint8Array) && !(v.vrm instanceof ArrayBuffer)) return false;
  if (v.thumbnail != null && typeof v.thumbnail !== 'string') return false;
  return true;
}

export function registerAvatarsHandlers(): void {
  ipcMain.handle('avatars:list', () => listAvatars());

  ipcMain.handle('avatars:getSelected', () => resolveSelectedAvatarId());

  ipcMain.handle('avatars:getFile', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid avatar id'));
    return getAvatarFile(id);
  });

  ipcMain.handle('avatars:import', (_event, payload: unknown) => {
    if (!isImportPayload(payload)) return Promise.reject(new Error('Invalid import payload'));
    const vrm = payload.vrm instanceof ArrayBuffer ? new Uint8Array(payload.vrm) : payload.vrm;
    return importAvatar({ name: payload.name, vrm, thumbnail: payload.thumbnail });
  });

  ipcMain.handle('avatars:setThumbnail', (_event, id: unknown, dataUrl: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid avatar id'));
    if (!isNonEmptyString(dataUrl)) return Promise.reject(new Error('Invalid thumbnail'));
    return setAvatarThumbnail(id, dataUrl);
  });

  ipcMain.handle('avatars:select', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid avatar id'));
    return selectAvatar(id);
  });

  ipcMain.handle('avatars:delete', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid avatar id'));
    return deleteAvatar(id);
  });

  // Маркетплейс (удалённый каталог, сеть — в main).
  ipcMain.handle('avatars:marketplaceList', () => listMarketplace());

  ipcMain.handle('avatars:download', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) return Promise.reject(new Error('Invalid avatar id'));
    return downloadMarketplaceAvatar(id);
  });
}
