import { create } from 'zustand';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import type {
  ModuleConfig,
  ModuleId,
  ModulesSettings,
  ProviderDraft,
} from '@renderer/pages/Modules/types';

/** Подсказки моделей поля Model (Suggested + All models); тип — из API на window. */
export type ModelSuggestions = Awaited<ReturnType<typeof window.electronModules.listModels>>;
/** kind'ы с каталогом моделей (openrouter/elevenlabs). */
export type SuggestionsKind = Parameters<typeof window.electronModules.listModels>[1];
/** Подсказки голосов TTS поля Voice; тип — из API на window. */
export type VoiceSuggestions = Awaited<ReturnType<typeof window.electronModules.listVoices>>;
/** kind'ы с подсказками голосов (elevenlabs/groq/xai/openai). */
export type VoiceSuggestionsKind = Parameters<typeof window.electronModules.listVoices>[0];

// Стор конфигурации AI-провайдеров модулей STT/LLM/TTS (раздел Modules). main
// владеет настройками в electron-store (домен IPC `modules:`), здесь —
// клиентское зеркало карты модулей и экшены через IPC. Активный провайдер
// каждого модуля читают адаптеры пайплайна напрямую через window.electronModules
// (не через этот стор) — стор обслуживает только UI раздела.

interface ModulesState {
  /** Карта модулей (null до первой загрузки). */
  modules: ModulesSettings | null;
  loading: boolean;
  error: string | null;
  /** id провайдеров, по которым идёт удаление (дизейбл карточки). */
  deletingIds: string[];
  /** Идёт сохранение провайдера из модалки add/edit (дизейбл submit). */
  saving: boolean;
  /** Подсказки моделей поля Model per `${module}:${kind}`. */
  modelSuggestions: Record<string, ModelSuggestions>;
  /** Ключи `${module}:${kind}`, по которым идёт загрузка подсказок (лоадер в поле). */
  modelSuggestionsLoading: string[];
  /** Подсказки голосов TTS per kind (модуль всегда tts — ключ без него). */
  voiceSuggestions: Record<string, VoiceSuggestions>;
  /** kind'ы, по которым идёт загрузка голосов (лоадер в поле Voice). */
  voiceSuggestionsLoading: string[];

  refresh: () => Promise<void>;
  /** Сбросить сообщение об ошибке (error глобален на раздел — чистим при заходе на страницу модуля). */
  clearError: () => void;
  addProvider: (module: ModuleId, draft: ProviderDraft) => Promise<void>;
  updateProvider: (module: ModuleId, id: string, draft: ProviderDraft) => Promise<void>;
  removeProvider: (module: ModuleId, id: string) => Promise<void>;
  selectProvider: (module: ModuleId, id: string | null) => Promise<void>;
  /** Тумблер модуля (свитчер на карточке): выключен = «нет активного провайдера» для пайплайна. */
  setModuleEnabled: (module: ModuleId, enabled: boolean) => Promise<void>;
  /**
   * Для закрытых каталогов нужен apiKey. В extra передаём план OpenCode
   * или адрес локального сервера. Подсказки храним по паре «модуль, провайдер»,
   * поэтому смена плана или адреса заменяет текущий список.
   */
  loadModelSuggestions: (
    module: ModuleId,
    kind: SuggestionsKind,
    apiKey?: string,
    extra?: string,
  ) => Promise<void>;
  /**
   * Загрузить подсказки для поля Voice. Для запросов к ElevenLabs, xAI
   * и Fish Audio нужен ключ. Если запрос не удался, остаётся ручной ввод.
   */
  loadVoiceSuggestions: (kind: VoiceSuggestionsKind, apiKey?: string) => Promise<void>;
}

// Заменить состояние одного модуля в карте, не трогая остальные.
function patchModule(
  modules: ModulesSettings | null,
  module: ModuleId,
  config: ModuleConfig,
): ModulesSettings | null {
  if (!modules) return modules;
  return { ...modules, [module]: config };
}

export const useModulesStore = create<ModulesState>((set, get) => ({
  modules: null,
  loading: true,
  error: null,
  deletingIds: [],
  saving: false,
  modelSuggestions: {},
  modelSuggestionsLoading: [],
  voiceSuggestions: {},
  voiceSuggestionsLoading: [],

  clearError: () => set({ error: null }),

  refresh: async () => {
    set((s) => ({ loading: s.modules === null, error: null }));
    try {
      const modules = await window.electronModules.getAll();
      set({ modules, loading: false });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  addProvider: async (module, draft) => {
    set({ saving: true, error: null });
    try {
      await window.electronModules.add(module, draft);
      // main — источник истины (присваивает id); перечитываем модуль целиком.
      const config = await window.electronModules.get(module);
      set((s) => ({ modules: patchModule(s.modules, module, config), saving: false }));
    } catch (err) {
      set({ saving: false, error: err instanceof Error ? err.message : String(err) });
      throw err; // модалка узнаёт об ошибке и не закрывается
    }
  },

  updateProvider: async (module, id, draft) => {
    set({ saving: true, error: null });
    try {
      await window.electronModules.update(module, id, draft);
      const config = await window.electronModules.get(module);
      set((s) => ({ modules: patchModule(s.modules, module, config), saving: false }));
      // Правка провайдера (ключ/модель/capability-флаги — возможно, активного) →
      // оркестратор перечитывает готовность модулей (бадж no-provider), а для LLM
      // ещё и пересобирает промпт/тулсет (как select/remove).
      void useAssistantStore.getState().refreshProviders();
    } catch (err) {
      set({ saving: false, error: err instanceof Error ? err.message : String(err) });
      throw err; // модалка узнаёт об ошибке и не закрывается
    }
  },

  removeProvider: async (module, id) => {
    set((s) => ({ deletingIds: [...s.deletingIds, id] }));
    try {
      const config = await window.electronModules.remove(module, id);
      set((s) => ({
        modules: patchModule(s.modules, module, config),
        deletingIds: s.deletingIds.filter((d) => d !== id),
      }));
      // Удаление могло сбросить активного провайдера модуля → обновить статус
      // агента (бадж no-provider следит за всеми тремя модулями).
      void useAssistantStore.getState().refreshProviders();
    } catch (err) {
      set((s) => ({
        deletingIds: s.deletingIds.filter((d) => d !== id),
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },

  loadModelSuggestions: async (module, kind, apiKey, extra) => {
    const key = `${module}:${kind}`;
    if (get().modelSuggestionsLoading.includes(key)) return;
    set((s) => ({ modelSuggestionsLoading: [...s.modelSuggestionsLoading, key] }));
    try {
      const suggestions = await window.electronModules.listModels(module, kind, apiKey, extra);
      set((s) => ({ modelSuggestions: { ...s.modelSuggestions, [key]: suggestions } }));
    } catch (err) {
      // Не показываем пользователю: подсказки — опциональное удобство, поле
      // работает и без них.
      console.warn('[modules] loadModelSuggestions failed:', err);
    } finally {
      set((s) => ({
        modelSuggestionsLoading: s.modelSuggestionsLoading.filter((k) => k !== key),
      }));
    }
  },

  loadVoiceSuggestions: async (kind, apiKey) => {
    if (get().voiceSuggestionsLoading.includes(kind)) return;
    set((s) => ({ voiceSuggestionsLoading: [...s.voiceSuggestionsLoading, kind] }));
    try {
      const suggestions = await window.electronModules.listVoices(kind, apiKey);
      set((s) => ({ voiceSuggestions: { ...s.voiceSuggestions, [kind]: suggestions } }));
    } catch (err) {
      // Как и модели: подсказки — опциональное удобство, поле работает без них.
      console.warn('[modules] loadVoiceSuggestions failed:', err);
    } finally {
      set((s) => ({
        voiceSuggestionsLoading: s.voiceSuggestionsLoading.filter((k) => k !== kind),
      }));
    }
  },

  selectProvider: async (module, id) => {
    const prev = get().modules;
    // Оптимистично переключаем выбор в локальной карте.
    if (prev) {
      const optimistic = { ...prev[module], selectedId: id };
      set({ modules: patchModule(prev, module, optimistic) });
    }
    try {
      const config = await window.electronModules.select(module, id);
      set((s) => ({ modules: patchModule(s.modules, module, config) }));
      // Смена активного провайдера любого модуля → обновить статус агента
      // (no-provider/standby; для LLM ещё и промпт/тулсет под способности).
      void useAssistantStore.getState().refreshProviders();
    } catch (err) {
      set({ modules: prev, error: err instanceof Error ? err.message : String(err) });
    }
  },

  setModuleEnabled: async (module, enabled) => {
    const prev = get().modules;
    // Оптимистично щёлкаем тумблер локально (мгновенный отклик свитчера).
    if (prev) {
      const optimistic = { ...prev[module], enabled };
      set({ modules: patchModule(prev, module, optimistic) });
    }
    try {
      const config = await window.electronModules.setEnabled(module, enabled);
      set((s) => ({ modules: patchModule(s.modules, module, config) }));
      // Тумблер меняет доступность модуля для пайплайна → обновить статус агента
      // (тристейт providers; для LLM ещё и промпт/тулсет под способности).
      void useAssistantStore.getState().refreshProviders();
    } catch (err) {
      set({ modules: prev, error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
