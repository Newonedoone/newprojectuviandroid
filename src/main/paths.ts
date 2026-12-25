import { app } from 'electron';
import { join } from 'node:path';

// Общие пути приложения. Вынесены отдельно, чтобы и низкоуровневый electron-store
// (store.ts), и контекстный слой агента (context/) ссылались на один источник
// пути, не завязываясь друг на друга.

/**
 * Рабочая папка приложения — `userData/workspace/`. Здесь лежит всё наше: общий
 * `config.json` (electron-store), общие каталоги (аватары, скиллы, MCP, логи) и
 * папки профилей (`profiles/`). `userData` Electron резолвит под ОС сам (macOS
 * `~/Library/Application Support/Uvi`, Windows `%APPDATA%\Uvi`, Linux
 * `~/.config/Uvi`) — хардкод-путей нет.
 */
export function getWorkspaceDir(): string {
  return join(app.getPath('userData'), 'workspace');
}

/**
 * Папка профилей — `workspace/profiles/<id>/`. Профиль = персонаж со своими
 * AGENTS.md/USER.md/MEMORY.md, историей (`sessions/`) и `config.json` профильных
 * настроек. Папку конкретного профиля отдаёт `getProfileDir()` (profiles/registry.ts).
 */
export function getProfilesDir(): string {
  return join(getWorkspaceDir(), 'profiles');
}

/**
 * Подкаталог рабочей папки для VRM-аватаров — `workspace/avatars/`. Единый
 * источник пути для слоя `src/main/avatars/`. Сюда сидятся дефолтные модели при
 * первом запуске и сюда же импортируются загруженные пользователем аватары.
 */
export function getAvatarsDir(): string {
  return join(getWorkspaceDir(), 'avatars');
}

/** Общий для всех профилей каталог автопроигрывания VRMA. */
export function getIdleAnimationsDir(): string {
  return join(getWorkspaceDir(), 'idle-animations');
}

/**
 * Подкаталог рабочей папки для скиллов (стандарт Agent Skills) —
 * `workspace/skills/<name>/`. Один скилл = папка с обязательным SKILL.md
 * (+ опциональные scripts/references/assets). Единый источник пути для слоя
 * `src/main/skills/`. Сюда сидятся дефолтные скиллы при первом запуске и сюда же
 * попадают созданные/загруженные/скачанные пользователем.
 */
export function getSkillsDir(): string {
  return join(getWorkspaceDir(), 'skills');
}

/**
 * В workspace/mcp-stdio/ хранятся npm-пакеты пользовательских серверов
 * и загружаемых пресетов. Встроенные серверы поставляются в resources/mcp-stdio.
 */
export function getMcpStdioDir(): string {
  return join(getWorkspaceDir(), 'mcp-stdio');
}

/**
 * Подкаталог рабочей папки для файловых логов приложения —
 * `workspace/logs/`. Дневные файлы `main-YYYY-MM-DD.log` пишет перехват
 * `console.*` main-процесса (`src/main/logging.ts`); там же retention-чистка
 * и страховочный кап размера.
 */
export function getLogsDir(): string {
  return join(getWorkspaceDir(), 'logs');
}

/**
 * Папка с ресурсами, поставляемыми вместе с приложением (дефолтные .vrm и пр.).
 * В деве лежит в корне проекта (`<root>/resources`), в собранном приложении —
 * рядом с `app.asar` (electron-builder `extraResources` кладёт их в
 * `process.resourcesPath`). Хардкод-путей нет — резолв по `app.isPackaged`.
 */
export function getBundledResourcesDir(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources');
}
