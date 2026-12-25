import { contextBridge } from 'electron';
import { electronAPI } from '@electron-toolkit/preload';
import { themeApi } from './api/theme';
import { avatarApi } from './api/avatar';
import { avatarsApi } from './api/avatars';
import { characterApi } from './api/character';
import { companionApi } from './api/companion';
import { sessionApi } from './api/session';
import { modulesApi } from './api/modules';
import { searchApi } from './api/search';
import { agentApi } from './api/agent';
import { approvalApi } from './api/approval';
import { settingsApi } from './api/settings';
import { schedulerApi } from './api/scheduler';
import { mcpApi } from './api/mcp';
import { speakersApi } from './api/speakers';
import { animationsApi } from './api/animations';
import { lipSyncApi } from './api/lipsync';
import { openAniApi } from './api/openani';
import { idleAnimationsApi } from './api/idle-animations';
import { skillsApi } from './api/skills';
import { trayApi } from './api/tray';
import { chatWindowApi } from './api/chat-window';
import { appFocusApi } from './api/app-focus';
import { updatesApi } from './api/updates';
import { migrationApi } from './api/migration';
import { appMenuApi } from './api/app-menu';
import { profilesApi } from './api/profiles';

// Тонкая точка сборки preload-слоя: сами API разнесены по доменным модулям в
// ./api/* (зеркально src/main/ipc/*), здесь — только их экспонирование на
// window через contextBridge. Добавляя домен: создай ./api/<feature>.ts с
// экспортом `<feature>Api`, заведи его в WINDOW_APIS и опиши форму в index.d.ts.

const api = {}; // зарезервированный неймспейс под кастомные API (пока пуст)

// Имя глобала на window → объект API. Имена в стиле `electron<Feature>`.
const WINDOW_APIS = {
  electronTheme: themeApi,
  electronAvatar: avatarApi,
  electronAvatars: avatarsApi,
  electronCharacter: characterApi,
  electronCompanion: companionApi,
  electronSession: sessionApi,
  electronModules: modulesApi,
  electronSearch: searchApi,
  electronAgent: agentApi,
  electronApproval: approvalApi,
  electronSettings: settingsApi,
  electronScheduler: schedulerApi,
  electronMcp: mcpApi,
  electronSpeakers: speakersApi,
  electronAnimations: animationsApi,
  electronLipSync: lipSyncApi,
  ...(__UVI_OPENANI__ ? { electronOpenAni: openAniApi } : {}),
  electronIdleAnimations: idleAnimationsApi,
  electronSkills: skillsApi,
  electronTray: trayApi,
  electronChatWindow: chatWindowApi,
  electronAppFocus: appFocusApi,
  electronUpdates: updatesApi,
  electronMigration: migrationApi,
  electronAppMenu: appMenuApi,
  electronProfiles: profilesApi,
} as const;

// Экспонируем Electron-API renderer'у только при включённой context isolation;
// иначе (изоляция выключена) кладём минимум прямо в window.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI);
    contextBridge.exposeInMainWorld('api', api);
    for (const [name, value] of Object.entries(WINDOW_APIS)) {
      contextBridge.exposeInMainWorld(name, value);
    }
  } catch (error) {
    console.error(error);
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI;
  // @ts-ignore (define in dts)
  window.api = api;
}
