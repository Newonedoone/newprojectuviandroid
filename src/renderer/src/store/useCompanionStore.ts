import { create } from 'zustand';
import { useAssistantStore } from './useAssistantStore';
import { disposeAvatar } from './useAvatarStore';
import {
  startCompanionAudioPump,
  stopCompanionAudioPump,
  startCompanionSubtitlePump,
  stopCompanionSubtitlePump,
} from '@renderer/lib/companion-link';

// Окно запускается из шапки или из истории. На любой странице размеры
// канваса Home совпадают с областью AppShell.Main без отступов под панели.
// Высоту ограничиваем окном на случай, если страница длиннее экрана.
function measureMainContentArea(): { width: number; height: number } | null {
  const main = document.querySelector('main');
  if (!main) return null;
  const cs = getComputedStyle(main);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const width = Math.round(main.clientWidth - padX);
  const height = Math.round(Math.min(main.clientHeight, window.innerHeight) - padY);
  if (width < 2 || height < 2) return null;
  return { width, height };
}

interface CompanionState {
  active: boolean;
  /** Идёт запуск/остановка — чтобы не дёргать кнопку повторно. */
  busy: boolean;
  /** Окно-компаньон создано, но аватар в нём ещё грузится (для заглушки Home). */
  loading: boolean;
  /** null до окончания загрузки и после закрытия. Ошибка тоже снимает лоадер. */
  modelState: 'ready' | 'paused' | 'error' | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export const useCompanionStore = create<CompanionState>((set, get) => {
  // Окно-компаньон может закрыться своей кнопкой — main уведомит, сбрасываем флаг.
  window.electronCompanion?.onClosed(() => {
    stopCompanionAudioPump();
    stopCompanionSubtitlePump();
    set({ active: false, busy: false, loading: false, modelState: null });
  });

  // Компаньон отрисовал аватар — снимаем лоадер заглушки на Home.
  window.electronCompanion?.onReady((modelState) => {
    set({ loading: false, modelState });
  });

  // Глобальный хоткей (срабатывает только пока открыт компаньон) → one-shot захват
  // одной реплики: слушает и сам завершает по концу речи.
  window.electronCompanion?.onHotkey(() => {
    useAssistantStore.getState().captureOnce();
  });

  return {
    active: false,
    busy: false,
    loading: false,
    modelState: null,

    start: async () => {
      if (get().active || get().busy) return;
      set({ busy: true, modelState: null });
      try {
        const size = measureMainContentArea();
        if (!size) {
          console.warn('[Companion] Failed to measure window size — launch cancelled.');
          return;
        }

        const ok = await window.electronCompanion.start(size);
        if (ok) {
          startCompanionAudioPump();
          startCompanionSubtitlePump();
          set({ active: true, loading: get().modelState === null });
          // Освобождаем и приостановленный движок, если запуск пришёл с другой
          // страницы. При неудачном старте окно Home сохраняет свою модель.
          disposeAvatar();
        }
      } catch (err) {
        console.error('[Companion] Launch failed:', err);
      } finally {
        set({ busy: false });
      }
    },

    stop: async () => {
      if (!get().active || get().busy) return;
      set({ busy: true });
      try {
        await window.electronCompanion.stop();
      } catch (err) {
        console.error('[Companion] Stop failed:', err);
      } finally {
        stopCompanionAudioPump();
        stopCompanionSubtitlePump();
        set({ active: false, busy: false, loading: false, modelState: null });
      }
    },
  };
});
