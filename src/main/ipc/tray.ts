import { ipcMain } from 'electron';
import { DEFAULT_TRAY_LABELS, updateTrayVoiceState, type TrayLabels } from '../tray';

// IPC трея (домен `tray:`). Здесь — только приём: renderer (AgentClient
// окна Home) репортит состояние голосового ввода для галочек меню + переведённые
// подписи пунктов (язык UI живёт в renderer). Обратные события шлёт
// main напрямую (tray:command — клики меню, tray.ts; tray:visibility — скрытие/
// показ окна при hide-to-tray, window.ts). Обёртка renderer'а — window.electronTray.

/** Кап длины подписи пункта меню (страховка границы; реальные строки ≤ 30 символов). */
const MAX_LABEL_LENGTH = 80;

/**
 * Подписи из payload: полный набор непустых строк по ключам DEFAULT_TRAY_LABELS —
 * иначе undefined (подписи игнорируются, состояние галочек применяется как есть).
 */
function parseLabels(raw: unknown): TrayLabels | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Partial<TrayLabels> = {};
  for (const key of Object.keys(DEFAULT_TRAY_LABELS) as (keyof TrayLabels)[]) {
    const value = src[key];
    if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_LABEL_LENGTH) {
      return undefined;
    }
    out[key] = value;
  }
  return out as TrayLabels;
}

export function registerTrayHandlers(): void {
  // Fire-and-forget (ipcRenderer.send): ответа репорт не требует. Невалидный
  // payload молча отбрасываем — трей останется на прежнем состоянии.
  ipcMain.on('tray:reportState', (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) return;
    const { micOn, micMode, muted, labels } = payload as Record<string, unknown>;
    if (typeof micOn !== 'boolean' || (micMode !== 'ptt' && micMode !== 'always')) return;
    if (typeof muted !== 'boolean') return;
    updateTrayVoiceState({ micOn, micMode, muted, labels: parseLabels(labels) });
  });
}
