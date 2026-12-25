import { create } from 'zustand';
import { useSkillsStore } from '@renderer/store/useSkillsStore';
import { useAssistantStore } from '@renderer/store/useAssistantStore';

// Стор витрины скиллов (таб Explore на странице Skills, UI «Explore»). Сеть — в main (IPC
// `skills:marketplaceList`/`skills:download`), здесь только клиентское состояние
// списка и статус скачивания. Признак «уже скачан» НЕ хранится тут — выводится
// из локального каталога (useSkillsStore) по совпадению id.

/** Тип элемента витрины = элемент списка из main (выводится из типизации window). */
export type SkillsMarketplaceItem = Awaited<
  ReturnType<typeof window.electronSkills.marketplaceList>
>[number];

interface SkillsMarketplaceState {
  items: SkillsMarketplaceItem[];
  loading: boolean;
  /** Список хотя бы раз успешно загружен (блокирующий лоадер — только до этого). */
  initialized: boolean;
  error: string | null;
  /** id, по которым сейчас идёт скачивание (лоадер на кнопке). */
  downloadingIds: string[];

  refresh: () => Promise<void>;
  download: (id: string) => Promise<void>;
}

export const useSkillsMarketplaceStore = create<SkillsMarketplaceState>((set) => ({
  items: [],
  loading: true,
  initialized: false,
  error: null,
  downloadingIds: [],

  refresh: async () => {
    // Лоадер — только при самой первой загрузке; иначе обновляем фоном.
    set((s) => ({ loading: !s.initialized, error: null }));
    try {
      const items = await window.electronSkills.marketplaceList();
      set({ items, loading: false, initialized: true });
    } catch (err) {
      // initialized не трогаем — при первой ошибке повторный заход ретраит с лоадером.
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  download: async (id) => {
    set((s) => ({ downloadingIds: [...s.downloadingIds, id] }));
    try {
      // main возвращает свежий ЛОКАЛЬНЫЙ список — скачанный скилл сразу в Added,
      // кнопка в витрине переключается на «Downloaded». Discovery-блок промпта
      // зависит от каталога — пересобираем контекст агента.
      const skills = await window.electronSkills.download(id);
      useSkillsStore.setState({ skills });
      void useAssistantStore
        .getState()
        .refreshContext()
        .catch((err) => console.error('[skills] refreshContext after download failed:', err));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => ({ downloadingIds: s.downloadingIds.filter((d) => d !== id) }));
    }
  },
}));
