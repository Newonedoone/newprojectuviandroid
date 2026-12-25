// ============================================
// BUILTIN TOOLS — ручное включение встроенных инструментов
// ============================================
// Настройки страницы Settings → Tools: общий выключатель встроенных тулов + список
// выключенных вручную (electron-store, домен `settings:`). Какие тулы управляются страницей
// и в каких группах — каталог в tools/native/index.ts; тулы каталога с group: null и MCP-тулы
// страницей не управляются.
//
// Здесь только НАСТРОЙКА пользователя. Итоговую доступность тула в ходе считает
// resolveAvailableTools (tools/registry.ts) — пересечение со способностями модели и фич:
// настройка может только сузить набор.

import { store } from '../store';
import { builtinToolCatalog, isControlledBuiltinTool, type BuiltinToolGroup } from './tools/native';
import type { ToolRisk } from './tools/registry';

/** Снимок настроек для страницы Settings → Tools (геттер и ответ мутаторов IPC). */
export interface BuiltinToolsState {
  /** Общий выключатель встроенных тулов. */
  enabled: boolean;
  /** Тулы страницы по группам, с ручным состоянием (не с итоговой доступностью). */
  groups: {
    id: BuiltinToolGroup;
    tools: { name: string; risk: ToolRisk; enabled: boolean }[];
  }[];
}

function readEnabled(): boolean {
  return store.get('builtinToolsEnabled') !== false;
}

// Только известные тулы страницы: мусор и снятые тулы в выборку не попадают.
function readDisabled(): Set<string> {
  const v = store.get('builtinToolsDisabled');
  return new Set(
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string' && isControlledBuiltinTool(x))
      : [],
  );
}

/** Снимок настроек страницы. */
export function getBuiltinToolsState(): BuiltinToolsState {
  const disabled = readDisabled();
  return {
    enabled: readEnabled(),
    groups: builtinToolCatalog().map((g) => ({
      id: g.id,
      tools: g.tools.map((t) => ({ ...t, enabled: !disabled.has(t.name) })),
    })),
  };
}

/** Общий выключатель (ручные состояния тулов не трогает). */
export function setBuiltinToolsEnabled(enabled: boolean): void {
  store.set('builtinToolsEnabled', enabled);
}

/** Ручное состояние одного тула. Имя — тул страницы (проверка на границе IPC). */
export function setBuiltinToolEnabled(name: string, enabled: boolean): void {
  const disabled = readDisabled();
  if (enabled) disabled.delete(name);
  else disabled.add(name);
  store.set('builtinToolsDisabled', [...disabled]);
}

/**
 * Фильтр ручной настройки для resolveAvailableTools: читает store ОДИН раз и отдаёт
 * проверку по имени. Тулы вне страницы (MCP, speaker-тулы) настройка не трогает — true.
 */
export function builtinToolsUserFilter(): (name: string) => boolean {
  const enabled = readEnabled();
  const disabled = readDisabled();
  return (name) => !isControlledBuiltinTool(name) || (enabled && !disabled.has(name));
}
