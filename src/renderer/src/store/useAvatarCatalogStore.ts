import { create } from 'zustand';
import { generateVrmThumbnail } from '@renderer/lib/avatar-thumbnail';
import { reloadSelectedAvatar } from '@renderer/store/useAvatarStore';
import { refreshProfiles } from '@renderer/store/useProfilesStore';

// Стор каталога VRM-аватаров (страница AvatarsPage). main владеет файлами в
// workspace/avatars (домен IPC `avatars:`), здесь — клиентское зеркало списка,
// выбор текущей модели и ленивая генерация превью для аватаров без .png (дефолт
// получает готовое превью при сиде — генерация для него запасной путь).
// Превью рендерится ОДНИМ офскрин-кадром (lib/avatar-thumbnail) — не в цикле.

/** Тип карточки = элемент списка из main (выводится из типизации window). */
export type CatalogAvatar = Awaited<ReturnType<typeof window.electronAvatars.list>>[number];

interface AvatarCatalogState {
  avatars: CatalogAvatar[];
  selectedId: string | null;
  /** Первичная загрузка списка. */
  loading: boolean;
  /**
   * Список хотя бы раз успешно загружен. Блокирующий лоадер показываем только до
   * первой удачной загрузки; повторные заходы на страницу обновляют каталог фоном
   * (стор не очищается при навигации), без мелькания лоадера.
   */
  initialized: boolean;
  error: string | null;
  /** Идёт импорт загруженного файла (дизейблим UI). */
  importing: boolean;
  /** id, по которым сейчас идёт операция удаления (дизейбл карточки). */
  deletingIds: string[];

  refresh: () => Promise<void>;
  importFromFile: (file: File) => Promise<void>;
  select: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useAvatarCatalogStore = create<AvatarCatalogState>((set, get) => ({
  avatars: [],
  selectedId: null,
  loading: true,
  initialized: false,
  error: null,
  importing: false,
  deletingIds: [],

  refresh: async () => {
    // Лоадер — только при самой первой загрузке; иначе обновляем фоном.
    set((s) => ({ loading: !s.initialized, error: null }));
    try {
      const [avatars, selectedId] = await Promise.all([
        window.electronAvatars.list(),
        window.electronAvatars.getSelected(),
      ]);
      set({ avatars, selectedId, loading: false, initialized: true });
      // Догенерировать превью для тех, у кого его ещё нет (витрина без превью,
      // дефолт, если готовое превью не скопировалось при сиде).
      void ensureThumbnails();
    } catch (err) {
      // initialized не трогаем — при первой ошибке повторный заход ретраит с лоадером.
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  importFromFile: async (file) => {
    set({ importing: true, error: null });
    try {
      const buffer = await file.arrayBuffer();
      // При импорте берём имя файла без .vrm, поскольку метаданные модели могут
      // содержать длинные технические названия.
      const fileName = file.name.replace(/\.vrm$/i, '').trim();
      // Превью генерим заранее (есть байты) — карточка появится сразу с картинкой.
      let thumbnail: string | null = null;
      try {
        thumbnail = (await generateVrmThumbnail(buffer)).dataUrl;
      } catch (err) {
        console.error('[avatars] failed to generate thumbnail on import:', err);
      }
      const name = fileName || 'Untitled avatar';
      const summary = await window.electronAvatars.import({
        name,
        vrm: new Uint8Array(buffer),
        thumbnail,
      });
      // Вставляем новую карточку в начало пользовательской части (после дефолтов).
      set((s) => ({ avatars: sortAvatars([summary, ...s.avatars]), importing: false }));
    } catch (err) {
      set({ importing: false, error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  select: async (id) => {
    const prev = get().selectedId;
    if (prev === id) return;
    set({ selectedId: id }); // оптимистично
    try {
      await window.electronAvatars.select(id);
      await reloadSelectedAvatar(); // перезагрузить движок Home под новый аватар
      refreshProfiles(); // превью активного профиля в переключателе
    } catch (err) {
      set({ selectedId: prev, error: err instanceof Error ? err.message : String(err) });
    }
  },

  remove: async (id) => {
    set((s) => ({ deletingIds: [...s.deletingIds, id] }));
    const wasSelected = get().selectedId === id;
    try {
      await window.electronAvatars.delete(id);
      // main мог переключить выбор на фолбэк — перечитываем список и selected.
      const [avatars, selectedId] = await Promise.all([
        window.electronAvatars.list(),
        window.electronAvatars.getSelected(),
      ]);
      set((s) => ({
        avatars,
        selectedId,
        deletingIds: s.deletingIds.filter((d) => d !== id),
      }));
      if (wasSelected) {
        await reloadSelectedAvatar(); // выбор сменился — обновить Home
        refreshProfiles(); // и превью активного профиля в переключателе
      }
    } catch (err) {
      set((s) => ({
        deletingIds: s.deletingIds.filter((d) => d !== id),
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },
}));

// Пресид-дефолты, закреплённые первыми (зеркало DEFAULT_AVATARS в main/avatars —
// при изменении там обновить и здесь; у renderer нет доступа к константе main).
// Ранжирование по id, не по builtin (флаг — дескриптивный, на него не опираемся).
// id дефолта — UUID, как у импортов и витрины; прежние `avatar-1`/
// `avatar-2` у старых установок — обычные локальные аватары без ранга.
const DEFAULT_AVATAR_IDS = ['fcc5c134-5c00-4929-9490-3afc380abef1'];

function defaultRank(id: string): number {
  const i = DEFAULT_AVATAR_IDS.indexOf(id);
  return i === -1 ? DEFAULT_AVATAR_IDS.length : i;
}

/** Сортировка как в main (listAvatars): закреплённые дефолты, builtin, свежие выше. */
function sortAvatars(list: CatalogAvatar[]): CatalogAvatar[] {
  return [...list].sort((a, b) => {
    const rankDiff = defaultRank(a.id) - defaultRank(b.id);
    if (rankDiff !== 0) return rankDiff;
    if (a.builtin !== b.builtin) return a.builtin ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

// Ленивая генерация превью: для каждого аватара без thumbnail тянем байты,
// рендерим один кадр, сохраняем PNG в main и обновляем карточку. Делаем
// ПОСЛЕДОВАТЕЛЬНО — один GL-контекст за раз, чтобы не нагружать GPU пачкой.
let thumbnailRun = false;
async function ensureThumbnails(): Promise<void> {
  if (thumbnailRun) return;
  thumbnailRun = true;
  try {
    // Берём актуальный снимок: те, у кого превью ещё нет.
    const pending = useAvatarCatalogStore.getState().avatars.filter((a) => !a.thumbnail);
    for (const avatar of pending) {
      try {
        const bytes = await window.electronAvatars.getFile(avatar.id);
        // Здесь нужно только превью — имя из меты не трогаем (дефолты с
        // кураторскими именами, импортированные имя получили при импорте).
        const { dataUrl } = await generateVrmThumbnail(bytes);
        await window.electronAvatars.setThumbnail(avatar.id, dataUrl);
        useAvatarCatalogStore.setState((s) => ({
          avatars: s.avatars.map((a) => (a.id === avatar.id ? { ...a, thumbnail: dataUrl } : a)),
        }));
        refreshProfiles(); // превью могло понадобиться переключателю профилей
      } catch (err) {
        console.error('[avatars] failed to generate thumbnail for', avatar.id, err);
      }
    }
  } finally {
    thumbnailRun = false;
  }
}
