import { create } from 'zustand';
import { useAvatarCatalogStore } from '@renderer/store/useAvatarCatalogStore';

// Стор витрины маркетплейса (таб Marketplace на странице Avatars). Сеть — в main
// (IPC `avatars:marketplaceList`/`avatars:download`), здесь только клиентское
// состояние списка и статус скачивания. Признак «уже скачан» НЕ хранится тут —
// он выводится из локального каталога (useAvatarCatalogStore): если в нём есть
// аватар с тем же id, значит модель уже в библиотеке.

/** Тип элемента витрины = элемент списка из main (выводится из типизации window). */
export type MarketplaceItem = Awaited<
  ReturnType<typeof window.electronAvatars.marketplaceList>
>[number];

interface MarketplaceState {
  items: MarketplaceItem[];
  loading: boolean;
  /**
   * Список хотя бы раз успешно загружен. Блокирующий лоадер показываем только до
   * первой удачной загрузки; дальше повторные заходы обновляют витрину фоном
   * (данные уже в сторе — он не очищается при навигации), без мелькания лоадера.
   */
  initialized: boolean;
  error: string | null;
  /** id, по которым сейчас идёт скачивание (лоадер на кнопке). */
  downloadingIds: string[];

  refresh: () => Promise<void>;
  download: (id: string) => Promise<void>;
}

export const useMarketplaceStore = create<MarketplaceState>((set) => ({
  items: [],
  loading: true,
  initialized: false,
  error: null,
  downloadingIds: [],

  refresh: async () => {
    // Лоадер — только при самой первой загрузке; иначе обновляем фоном.
    set((s) => ({ loading: !s.initialized, error: null }));
    try {
      const items = await window.electronAvatars.marketplaceList();
      set({ items, loading: false, initialized: true });
    } catch (err) {
      // initialized не трогаем — при первой ошибке повторный заход ретраит с лоадером.
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  download: async (id) => {
    set((s) => ({ downloadingIds: [...s.downloadingIds, id] }));
    try {
      await window.electronAvatars.download(id);
      // Скачанный аватар стал локальным — обновляем каталог «Added», чтобы он
      // там появился и кнопка в витрине переключилась на «Downloaded».
      await useAvatarCatalogStore.getState().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => ({ downloadingIds: s.downloadingIds.filter((d) => d !== id) }));
    }
  },
}));
