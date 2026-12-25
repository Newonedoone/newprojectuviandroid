import { ipcMain } from 'electron';
import {
  createProfile,
  deleteProfile,
  listProfileSummaries,
  renameProfile,
  type NewProfileSource,
  type ProfileSummary,
} from '../profiles';
import { getActiveProfileId, listProfiles, setActiveProfileId } from '../profiles/registry';
import { isAgentIdle, switchAgentProfile } from './agent';
import { closeCompanion } from './companion';
import { closeChatWindow } from './chat-window';
import { closeApprovalWindow } from './approval';
import { refreshMcp } from '../mcp/manager';
import { forgetLastVoice } from '../speakers';
import { cancelAllSttPrefetches } from '../agent/stt-prefetch';
import { getMainWindow } from '../window';
import { resetLipSync } from './lipsync';
import { resetOpenAni } from './openani';
import { refreshTrayMenu } from '../tray';

// IPC профилей (домен `profiles:`): список для переключателя, создание,
// переименование, удаление и переключение. Профиль = персонаж со своими документами,
// историей и настройками (см. profiles/registry.ts).
//
// Переключение — единственное место, где перечислено всё, что зависит от профиля
// в процессе main. Renderer окна Home при этом перезапускается целиком (reload): все
// его сторы, клиент агента и движок аватара поднимаются заново уже на новом профиле,
// вместо поштучного сброса каждого.

let switching = false;

async function switchProfile(id: string): Promise<void> {
  if (id === getActiveProfileId()) return;
  const target = listProfiles().find((p) => p.id === id);
  if (!target) throw new Error(`Unknown profile: ${id}`);
  if (switching) throw new Error('A profile switch is already in progress');
  // Ход атомарен (как при смене сессии): пока агент отвечает или Home в режиме
  // редактирования, профиль не меняем — UI держит переключатель недоступным.
  if (!isAgentIdle()) throw new Error('The companion is busy, try again when the turn is over');

  switching = true;
  try {
    // Окна, живущие состоянием прежнего профиля: компаньон (его аватар и кадр), окно
    // чата (зеркало его сессии), окно подтверждения инструмента.
    closeCompanion();
    closeChatWindow();
    closeApprovalWindow();

    resetLipSync();
    if (__UVI_OPENANI__) resetOpenAni();
    setActiveProfileId(id);
    // Трей: галочка сквозных кликов компаньона — настройка профиля.
    refreshTrayMenu();

    // С этого места профиль уже сменён: сбой ниже логируем, но renderer перезапускаем
    // в любом случае — иначе окно Home осталось бы на прежнем профиле.
    try {
      // Процессная память, привязанная к прежнему профилю.
      forgetLastVoice();
      cancelAllSttPrefetches();
      // Агент: чистый контекст без сессии, mute и провайдеры нового профиля, его промпт.
      await switchAgentProfile();
    } catch (e) {
      console.error('[profiles] agent reset after the switch failed:', e);
    }
    // Коннекторы: включённость своя у профиля. Подъём серверов бывает долгим (холодный
    // старт) — не ждём, тулы появятся в реестре по готовности, как при старте приложения.
    void refreshMcp().catch((e) => console.error('[profiles] refreshMcp failed:', e));

    console.log(`[profiles] switched to "${target.name}"`);
  } finally {
    switching = false;
  }

  // Перезапуск renderer окна Home — на тик позже, чтобы invoke успел вернуть ответ.
  const win = getMainWindow();
  if (win) setImmediate(() => win.webContents.reload());
}

function isNewProfileSource(value: unknown): value is NewProfileSource {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return v.kind === 'default' || (v.kind === 'copy' && typeof v.fromId === 'string');
}

export function registerProfilesHandlers(): void {
  ipcMain.handle('profiles:list', (): Promise<ProfileSummary[]> => listProfileSummaries());

  ipcMain.handle(
    'profiles:create',
    async (_event, name: unknown, source: unknown): Promise<ProfileSummary[]> => {
      if (typeof name !== 'string') return Promise.reject(new Error('name must be a string'));
      if (!isNewProfileSource(source)) return Promise.reject(new Error('Invalid profile source'));
      await createProfile(name, source);
      return listProfileSummaries();
    },
  );

  ipcMain.handle(
    'profiles:rename',
    (_event, id: unknown, name: unknown): Promise<ProfileSummary[]> => {
      if (typeof id !== 'string') return Promise.reject(new Error('id must be a string'));
      if (typeof name !== 'string') return Promise.reject(new Error('name must be a string'));
      renameProfile(id, name);
      return listProfileSummaries();
    },
  );

  ipcMain.handle('profiles:delete', async (_event, id: unknown): Promise<ProfileSummary[]> => {
    if (typeof id !== 'string') return Promise.reject(new Error('id must be a string'));
    await deleteProfile(id);
    return listProfileSummaries();
  });

  // Переключение: после ответа окно Home перезагружается (см. switchProfile).
  ipcMain.handle('profiles:switch', (_event, id: unknown): Promise<void> => {
    if (typeof id !== 'string') return Promise.reject(new Error('id must be a string'));
    return switchProfile(id);
  });
}
