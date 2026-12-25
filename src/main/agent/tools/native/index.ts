// ============================================
// NATIVE TOOLS — регистрация встроенных инструментов
// ============================================
// Единая точка регистрации нативных (Electron/Node) инструментов в реестр.
// Вызывается при инициализации оркестратора.
//
// Каталог-регистрация: тул регистрируется ТОЛЬКО строкой
// каталога BUILTIN_TOOLS, а строка требует группу страницы Settings → Tools — поэтому
// новый встроенный тул нельзя забыть показать там. group: null — тул на странице не
// показывается и ни ручными переключателями, ни общим выключателем не управляется
// (speaker-тулы: их включает распознавание говорящих в Settings → Voice). Порядок
// каталога = порядок регистрации = порядок тулов в запросе к LLM (не перетасовывать
// без нужды); порядок групп на странице задаёт BUILTIN_TOOL_GROUPS.

import { registerTool, type AgentTool, type ToolRisk } from '../registry';
import { openUrlTool } from './open-url';
import { openPathTool } from './open-path';
import { openAppTool } from './open-app';
import { screenshotTool } from './screenshot';
import { webSearchTool } from './web-search';
import { webFetchTool } from './web-fetch';
import { downloadFileTool } from './download-file';
import { saveAttachmentTool } from './save-attachment';
import { sendFileTool } from './send-file';
import { rememberTool, recallTool } from './memory';
import { updateUserTool } from './update-user';
import { getTimeTool, setReminderTool, scheduleTaskTool, listScheduledTool } from './scheduler';
import { waitTool } from './wait';
import { clipboardReadTool, clipboardWriteTool } from './clipboard';
import { readFileTool } from './fs/read-file';
import { listDirTool } from './fs/list-dir';
import { searchFilesTool } from './fs/search-files';
import { searchInFilesTool } from './fs/search-in-files';
import { readImageTool } from './fs/read-image';
import { writeFileTool } from './fs/write-file';
import { editFileTool } from './fs/edit-file';
import { deleteFileTool } from './fs/delete-file';
import { moveFileTool } from './fs/move-file';
import { copyFileTool } from './fs/copy-file';
import { createFolderTool } from './fs/create-folder';
import { showInFolderTool } from './fs/show-in-folder';
import { systemInfoTool } from './system-info';
import { compactConversationTool } from './compact';
import { enrollSpeakerTool, forgetSpeakerTool } from './speakers';
import { loadSkillTool } from './load-skill';

/** Группа страницы Settings → Tools (заголовок списка; своего переключателя у группы нет). */
export type BuiltinToolGroup =
  | 'screen'
  | 'web'
  | 'files-read'
  | 'files-write'
  | 'apps'
  | 'memory'
  | 'time'
  | 'system'
  | 'messengers'
  | 'other';

/** Порядок групп на странице Settings → Tools. */
export const BUILTIN_TOOL_GROUPS: readonly BuiltinToolGroup[] = [
  'screen',
  'web',
  'files-read',
  'files-write',
  'apps',
  'memory',
  'time',
  'system',
  'messengers',
  'other',
];

interface BuiltinToolEntry {
  tool: AgentTool;
  /** null — на странице Settings → Tools нет, настройками страницы не управляется. */
  group: BuiltinToolGroup | null;
}

const BUILTIN_TOOLS: readonly BuiltinToolEntry[] = [
  { tool: openUrlTool, group: 'apps' },
  { tool: openPathTool, group: 'apps' }, // открыть файл/папку в дефолтном приложении (sensitive)
  { tool: openAppTool, group: 'apps' }, // запустить приложение по имени (dangerous, OS-aware)
  { tool: screenshotTool, group: 'screen' }, // зрение (vision-only, sensitive)
  { tool: webSearchTool, group: 'web' }, // веб-поиск (sensitive)
  { tool: webFetchTool, group: 'web' }, // чтение страницы (sensitive)
  { tool: downloadFileTool, group: 'web' }, // скачать файл по URL на диск (sensitive)
  { tool: saveAttachmentTool, group: 'messengers' }, // сохранить вложение мессенджера (sensitive)
  { tool: sendFileTool, group: 'messengers' }, // отправить файл в мессенджер (dangerous)
  { tool: rememberTool, group: 'memory' }, // память: сохранить (safe)
  { tool: recallTool, group: 'memory' }, // память: вспомнить (safe)
  { tool: updateUserTool, group: 'memory' }, // обновить профиль пользователя USER.md (safe)
  { tool: getTimeTool, group: 'time' }, // текущее время (safe)
  { tool: setReminderTool, group: 'time' }, // поставить одиночное напоминание (safe)
  { tool: scheduleTaskTool, group: 'time' }, // запланировать задачу (once/recurring + действия) (safe)
  { tool: listScheduledTool, group: 'time' }, // посмотреть задачи планировщика (safe, voice_note)
  { tool: waitTool, group: 'time' }, // пауза внутри хода до 30 с (safe)
  { tool: clipboardReadTool, group: 'system' }, // прочитать буфер (sensitive)
  { tool: clipboardWriteTool, group: 'system' }, // записать буфер (sensitive)
  { tool: readFileTool, group: 'files-read' }, // прочитать текстовый файл (sensitive)
  { tool: listDirTool, group: 'files-read' }, // список папки (sensitive)
  { tool: searchFilesTool, group: 'files-read' }, // поиск файлов по имени (sensitive)
  { tool: searchInFilesTool, group: 'files-read' }, // поиск по содержимому файлов и документов (sensitive)
  { tool: readImageTool, group: 'files-read' }, // посмотреть картинку-файл (sensitive, vision)
  { tool: writeFileTool, group: 'files-write' }, // создать/перезаписать/дописать текстовый файл (dangerous)
  { tool: editFileTool, group: 'files-write' }, // точечная правка текстового файла old→new (dangerous)
  { tool: deleteFileTool, group: 'files-write' }, // удалить файл (dangerous)
  { tool: moveFileTool, group: 'files-write' }, // переместить/переименовать файл/папку (dangerous)
  { tool: copyFileTool, group: 'files-write' }, // скопировать файл/папку (dangerous)
  { tool: createFolderTool, group: 'files-write' }, // создать папку (sensitive)
  { tool: showInFolderTool, group: 'apps' }, // показать в файловом менеджере (safe)
  { tool: systemInfoTool, group: 'system' }, // инфо о машине: диск/RAM/ОС (sensitive)
  { tool: compactConversationTool, group: 'other' }, // сжать/суммаризировать диалог (safe)
  { tool: enrollSpeakerTool, group: null }, // запомнить голос по имени (safe); включается в Voice
  { tool: forgetSpeakerTool, group: null }, // забыть голос (safe); включается в Voice
  { tool: loadSkillTool, group: 'other' }, // прочитать инструкции скилла (safe, Activation)
  // Анимации аватара нативными тулами НЕ регистрируются: они приходят из MCP
  // stdio-паков uvi-motions и uvi-dances (пресеты Connectors) через VRMA-маркеры
  // (tools/mcp-vrma.ts).
];

// Группа по имени тула (только тулы страницы Settings → Tools).
const GROUP_BY_NAME = new Map<string, BuiltinToolGroup>(
  BUILTIN_TOOLS.flatMap((e) => (e.group ? [[e.tool.name, e.group] as const] : [])),
);

let registered = false;

/** Зарегистрировать все встроенные инструменты (идемпотентно). */
export function registerNativeTools(): void {
  if (registered) return;
  registered = true;
  for (const e of BUILTIN_TOOLS) registerTool(e.tool);
}

/** Тул управляется страницей Settings → Tools (встроенный и с группой). MCP и speaker-тулы — нет. */
export function isControlledBuiltinTool(name: string): boolean {
  return GROUP_BY_NAME.has(name);
}

/** Имена всех встроенных тулов, включая не показанные на странице (диагностика в логе). */
export function builtinToolNames(): string[] {
  return BUILTIN_TOOLS.map((e) => e.tool.name);
}

/**
 * Тулы страницы Settings → Tools по группам: порядок групп — BUILTIN_TOOL_GROUPS, внутри —
 * каталог. risk — колонка «Риск» таблицы страницы (тот же тир, что у approval-гейта).
 */
export function builtinToolCatalog(): {
  id: BuiltinToolGroup;
  tools: { name: string; risk: ToolRisk }[];
}[] {
  return BUILTIN_TOOL_GROUPS.map((id) => ({
    id,
    tools: BUILTIN_TOOLS.filter((e) => e.group === id).map((e) => ({
      name: e.tool.name,
      risk: e.tool.risk,
    })),
  }));
}
