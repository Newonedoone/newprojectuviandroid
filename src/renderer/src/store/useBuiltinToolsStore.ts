import { create } from 'zustand';
import { useAssistantStore } from '@renderer/store/useAssistantStore';

// Стор страницы Settings → Tools: клиентское зеркало настроек
// встроенных инструментов. Настройки и каталог (список тулов и группы) живут в main —
// зеркала каталога в renderer нет. Мутаторы main возвращают свежий снимок целиком — кладём
// его и дёргаем refreshContext: сегменты системного промпта зависят от доступных тулов, и
// это ЕДИНАЯ точка, чтобы ни один вызов не забыл пересобрать промпт (паттерн useSkillsStore).

/** Снимок настроек (выводится из типизации window). */
export type BuiltinToolsState = Awaited<ReturnType<typeof window.electronSettings.getBuiltinTools>>;

interface BuiltinToolsStore {
  /** null — ещё не загружено. */
  state: BuiltinToolsState | null;
  refresh: () => Promise<void>;
  /** Общий выключатель встроенных тулов (ручные состояния main сохраняет). */
  setAllEnabled: (enabled: boolean) => Promise<void>;
  setToolEnabled: (name: string, enabled: boolean) => Promise<void>;
}

/** Положить свежий снимок из main и пересобрать системный промпт агента. */
function applyState(state: BuiltinToolsState): void {
  useBuiltinToolsStore.setState({ state });
  // Fire-and-forget: сбой пересборки промпта не должен ломать переключатель
  // (оркестратор и сам логирует свои ошибки).
  void useAssistantStore
    .getState()
    .refreshContext()
    .catch((err) => console.error('[tools] refreshContext after change failed:', err));
}

export const useBuiltinToolsStore = create<BuiltinToolsStore>((set) => ({
  state: null,

  refresh: async () => {
    try {
      set({ state: await window.electronSettings.getBuiltinTools() });
    } catch (err) {
      console.error('[tools] failed to load built-in tools settings:', err);
    }
  },

  setAllEnabled: async (enabled) => {
    try {
      applyState(await window.electronSettings.setBuiltinToolsEnabled(enabled));
    } catch (err) {
      console.error('[tools] failed to switch built-in tools:', err);
    }
  },

  setToolEnabled: async (name, enabled) => {
    try {
      applyState(await window.electronSettings.setBuiltinToolEnabled(name, enabled));
    } catch (err) {
      console.error(`[tools] failed to switch tool "${name}":`, err);
    }
  },
}));
