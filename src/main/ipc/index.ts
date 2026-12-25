import { registerThemeHandlers } from './theme';
import { registerPingHandler } from './ping';
import { registerAvatarHandlers } from './avatar';
import { registerCompanionHandlers } from './companion';
import { registerCharacterHandlers } from './character';
import { registerSessionHandlers } from './session';
import { registerAvatarsHandlers } from './avatars';
import { registerModulesHandlers } from './modules';
import { registerSearchHandlers } from './search';
import { registerAgentHandlers } from './agent';
import { registerApprovalHandlers } from './approval';
import { registerSettingsHandlers } from './settings';
import { registerSchedulerHandlers } from './scheduler';
import { registerMcpHandlers } from './mcp';
import { registerSpeakersHandlers } from './speakers';
import { registerAnimationsHandlers } from './animations';
import { registerLipSyncHandlers } from './lipsync';
import { registerOpenAniHandlers } from './openani';
import { registerIdleAnimationsHandlers } from './idle-animations';
import { registerSkillsHandlers } from './skills';
import { registerTrayHandlers } from './tray';
import { registerChatWindowHandlers } from './chat-window';
import { registerAppFocusHandlers } from './app-focus';
import { registerUpdatesHandlers } from './updates';
import { registerMigrationHandlers } from './migration';
import { registerAppMenuHandlers } from './app-menu';
import { registerProfilesHandlers } from './profiles';

export function registerAllIpcHandlers(): void {
  registerPingHandler(); // пример простого канала
  registerThemeHandlers();
  registerAvatarHandlers(); // transform положения модели на Home (домен `avatar:`)
  registerAvatarsHandlers(); // каталог VRM-аватаров (домен `avatars:`)
  registerCompanionHandlers();
  registerCharacterHandlers();
  registerSessionHandlers();
  registerModulesHandlers(); // конфигурация AI-провайдеров модулей (домен `modules:`)
  registerSearchHandlers(); // конфигурация провайдеров веб-поиска (домен `search:`)
  registerAgentHandlers(); // агентский оркестратор «мозг» в main (домен `agent:`)
  registerApprovalHandlers(); // окно подтверждения вызова инструментов (домен `approval:`)
  registerSettingsHandlers(); // пользовательские настройки приложения (домен `settings:`)
  registerSchedulerHandlers(); // планировщик задач — список/создание/удаление/запуск (домен `scheduler:`)
  registerMcpHandlers(); // конфигурация MCP-серверов — список/добавление/refresh/test (домен `mcp:`)
  registerSpeakersHandlers(); // распознавание говорящих — тогл/галерея голосов (домен `speakers:`)
  registerAnimationsHandlers(); // доставка VRMA-клипов аватару — broadcast+ack (домен `animations:`)
  registerLipSyncHandlers();
  if (__UVI_OPENANI__) registerOpenAniHandlers();
  if (__UVI_IDLE_ANIMATIONS__) registerIdleAnimationsHandlers();
  registerSkillsHandlers(); // каталог скиллов Agent Skills — список/CRUD/импорт/маркетплейс (домен `skills:`)
  registerTrayHandlers(); // трей — репорт состояния голосового ввода для галочек меню (домен `tray:`)
  registerChatWindowHandlers(); // отдельное окно текстового чата — зеркало ChatPage (домен `chatWindow:`)
  registerAppFocusHandlers(); // фокус на уровне приложения — полный FPS аватара при фокусе во вторичных окнах (домен `appFocus:`)
  registerUpdatesHandlers(); // автообновление — снимок состояния + установка сейчас (домен `updates:`)
  registerMigrationHandlers(); // миграционный мостик смены подписи macOS — Download/Quit&Install (домен `migration:`)
  registerAppMenuHandlers(); // меню приложения — подписи пунктов на языке UI из renderer (домен `appMenu:`)
  registerProfilesHandlers(); // профили-персонажи — список/создание/удаление/переключение (домен `profiles:`)
}
