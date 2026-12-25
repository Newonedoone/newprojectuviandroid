import { create } from 'zustand';
import type { SearchProviderDraft, SearchSettings } from '@renderer/pages/Modules/search/types';

// Стор конфигурации провайдеров веб-поиска (раздел Web Search на ModulesPage). main
// владеет настройками в electron-store (домен IPC `search:`), здесь — клиентское
// зеркало и экшены через IPC. Активного провайдера для инструментов main читает
// напрямую (getActiveSearchProvider) — стор обслуживает только UI. Отдельно от
// useModulesStore (STT/LLM/TTS): провайдеры поиска — другой домен.

interface SearchState {
  /** Состояние раздела (null до первой загрузки). */
  settings: SearchSettings | null;
  loading: boolean;
  error: string | null;
  /** id провайдеров, по которым идёт удаление (дизейбл карточки). */
  deletingIds: string[];
  /** Идёт сохранение провайдера из модалки add/edit (дизейбл submit). */
  saving: boolean;

  refresh: () => Promise<void>;
  clearError: () => void;
  addProvider: (draft: SearchProviderDraft) => Promise<void>;
  updateProvider: (id: string, draft: SearchProviderDraft) => Promise<void>;
  removeProvider: (id: string) => Promise<void>;
  selectProvider: (id: string | null) => Promise<void>;
  /** Тумблер раздела (свитчер на карточке): выключено ⇒ web_search неактивен. */
  setEnabled: (enabled: boolean) => Promise<void>;
}

export const useSearchStore = create<SearchState>((set, get) => ({
  settings: null,
  loading: true,
  error: null,
  deletingIds: [],
  saving: false,

  clearError: () => set({ error: null }),

  refresh: async () => {
    set((s) => ({ loading: s.settings === null, error: null }));
    try {
      const settings = await window.electronSearch.getAll();
      set({ settings, loading: false });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  addProvider: async (draft) => {
    set({ saving: true, error: null });
    try {
      await window.electronSearch.add(draft);
      // main — источник истины (присваивает id); перечитываем состояние целиком.
      const settings = await window.electronSearch.getAll();
      set({ settings, saving: false });
    } catch (err) {
      set({ saving: false, error: err instanceof Error ? err.message : String(err) });
      throw err; // модалка узнаёт об ошибке и не закрывается
    }
  },

  updateProvider: async (id, draft) => {
    set({ saving: true, error: null });
    try {
      await window.electronSearch.update(id, draft);
      const settings = await window.electronSearch.getAll();
      set({ settings, saving: false });
    } catch (err) {
      set({ saving: false, error: err instanceof Error ? err.message : String(err) });
      throw err; // модалка узнаёт об ошибке и не закрывается
    }
  },

  removeProvider: async (id) => {
    set((s) => ({ deletingIds: [...s.deletingIds, id] }));
    try {
      const settings = await window.electronSearch.remove(id);
      set((s) => ({ settings, deletingIds: s.deletingIds.filter((d) => d !== id) }));
    } catch (err) {
      set((s) => ({
        deletingIds: s.deletingIds.filter((d) => d !== id),
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },

  selectProvider: async (id) => {
    const prev = get().settings;
    // Оптимистично переключаем выбор локально.
    if (prev) set({ settings: { ...prev, selectedId: id } });
    try {
      const settings = await window.electronSearch.select(id);
      set({ settings });
    } catch (err) {
      set({ settings: prev, error: err instanceof Error ? err.message : String(err) });
    }
  },

  setEnabled: async (enabled) => {
    const prev = get().settings;
    // Оптимистично щёлкаем тумблер локально (мгновенный отклик свитчера). Статус
    // агента не трогаем: web_search читает активного провайдера в момент вызова.
    if (prev) set({ settings: { ...prev, enabled } });
    try {
      const settings = await window.electronSearch.setEnabled(enabled);
      set({ settings });
    } catch (err) {
      set({ settings: prev, error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
