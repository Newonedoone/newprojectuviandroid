import { create } from 'zustand';
import { useAssistantStore } from '@renderer/store/useAssistantStore';

// Стор каталога скиллов (страница Skills, таб Added). main владеет файлами в
// workspace/skills (домен IPC `skills:`), здесь — клиентское зеркало списка и
// статусы операций. Мутаторы main возвращают свежий список целиком (паттерн
// connectors) — кладём его и дёргаем refreshContext: Discovery-блок системного
// промпта зависит от каталога/включённости, и это ЕДИНАЯ точка, чтобы ни один
// вызов не забыл пересобрать промпт.

/** Тип карточки = элемент списка из main (выводится из типизации window). */
export type SkillSummary = Awaited<ReturnType<typeof window.electronSkills.list>>[number];
/** Полный скилл для страницы редактирования. */
export type SkillDetails = Awaited<ReturnType<typeof window.electronSkills.get>>;
/** Поля страницы создания/редактирования. */
export type SkillEditorFields = Parameters<typeof window.electronSkills.create>[0];
/** Полезная нагрузка модалки Upload skill. */
export type ImportSkillPayload = Parameters<typeof window.electronSkills.import>[0];

interface SkillsState {
  skills: SkillSummary[];
  /** Первичная загрузка списка. */
  loading: boolean;
  /**
   * Список хотя бы раз успешно загружен. Блокирующий лоадер — только до первой
   * удачной загрузки; повторные заходы обновляют каталог фоном (стор не
   * очищается при навигации), без мелькания лоадера.
   */
  initialized: boolean;
  error: string | null;
  /** id, по которым сейчас идёт операция (свитч/удаление) — дизейбл карточки. */
  mutatingIds: string[];
  /** Идёт импорт загруженного файла (лоадер в модалке Upload). */
  importing: boolean;

  refresh: () => Promise<void>;
  /** Создать скилл (страница /skills/new). Ошибка пробрасывается — Alert на странице. */
  createSkill: (fields: SkillEditorFields) => Promise<void>;
  /** Обновить скилл (страница /skills/:id/edit). Ошибка пробрасывается. */
  updateSkill: (id: string, fields: SkillEditorFields) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Выключить скилл в других профилях — после этого его можно удалить. */
  disableInOtherProfiles: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  /** Импорт из модалки Upload. Ошибка пробрасывается — Alert в модалке. */
  importSkill: (payload: ImportSkillPayload) => Promise<void>;
}

/** Положить свежий список из main и пересобрать системный промпт агента. */
function applyList(list: SkillSummary[]): void {
  useSkillsStore.setState({ skills: list });
  // Fire-and-forget: сбой пересборки промпта не должен ломать UI-операцию
  // (оркестратор и сам логирует свои ошибки).
  void useAssistantStore
    .getState()
    .refreshContext()
    .catch((err) => console.error('[skills] refreshContext after mutation failed:', err));
}

export const useSkillsStore = create<SkillsState>((set) => ({
  skills: [],
  loading: true,
  initialized: false,
  error: null,
  mutatingIds: [],
  importing: false,

  refresh: async () => {
    // Лоадер — только при самой первой загрузке; иначе обновляем фоном.
    set((s) => ({ loading: !s.initialized, error: null }));
    try {
      const skills = await window.electronSkills.list();
      set({ skills, loading: false, initialized: true });
    } catch (err) {
      // initialized не трогаем — при первой ошибке повторный заход ретраит с лоадером.
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  createSkill: async (fields) => {
    applyList(await window.electronSkills.create(fields));
  },

  updateSkill: async (id, fields) => {
    applyList(await window.electronSkills.update(id, fields));
  },

  remove: async (id) => {
    set((s) => ({ mutatingIds: [...s.mutatingIds, id] }));
    try {
      applyList(await window.electronSkills.delete(id));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => ({ mutatingIds: s.mutatingIds.filter((m) => m !== id) }));
    }
  },

  disableInOtherProfiles: async (id) => {
    set((s) => ({ mutatingIds: [...s.mutatingIds, id] }));
    try {
      // Активный профиль не меняется — промпт пересобирать незачем, кладём только список.
      set({ skills: await window.electronSkills.disableInOtherProfiles(id) });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => ({ mutatingIds: s.mutatingIds.filter((m) => m !== id) }));
    }
  },

  setEnabled: async (id, enabled) => {
    set((s) => ({ mutatingIds: [...s.mutatingIds, id] }));
    try {
      applyList(await window.electronSkills.setEnabled(id, enabled));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => ({ mutatingIds: s.mutatingIds.filter((m) => m !== id) }));
    }
  },

  importSkill: async (payload) => {
    set({ importing: true });
    try {
      applyList(await window.electronSkills.import(payload));
    } finally {
      set({ importing: false });
    }
  },
}));
