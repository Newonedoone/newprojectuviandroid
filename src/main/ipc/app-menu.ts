import { ipcMain } from 'electron';
import { DEFAULT_APP_MENU_LABELS, setAppMenuLabels, type AppMenuLabels } from '../app-menu';

// IPC меню приложения (домен `appMenu:`). Только приём:
// renderer окна Home присылает переведённые подписи пунктов (язык UI живёт в
// renderer — как у трея, ipc/tray.ts). Обёртка renderer'а — window.electronAppMenu.

/** Кап длины подписи пункта меню (страховка границы; реальные строки ≤ 40 символов). */
const MAX_LABEL_LENGTH = 80;

/** Полный набор непустых строк по ключам DEFAULT_APP_MENU_LABELS — иначе null (репорт игнорируется). */
function parseLabels(raw: unknown): AppMenuLabels | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const src = raw as Record<string, unknown>;
  const out: Partial<AppMenuLabels> = {};
  for (const key of Object.keys(DEFAULT_APP_MENU_LABELS) as (keyof AppMenuLabels)[]) {
    const value = src[key];
    if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_LABEL_LENGTH) {
      return null;
    }
    out[key] = value;
  }
  return out as AppMenuLabels;
}

export function registerAppMenuHandlers(): void {
  // Fire-and-forget (ipcRenderer.send): ответа не требует; невалидный payload
  // молча отбрасываем — меню остаётся на прежних подписях.
  ipcMain.on('appMenu:setLabels', (_event, payload: unknown) => {
    const labels = parseLabels(payload);
    if (labels) setAppMenuLabels(labels);
  });
}
