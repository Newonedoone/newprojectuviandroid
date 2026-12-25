import { create } from 'zustand';
import type { BodyFailure } from '../../../preload/openani';

type Settings = Awaited<ReturnType<typeof window.electronSettings.getAvatarAnimation>>;
type Key = Parameters<typeof window.electronSettings.setAvatarAnimation>[1];

export const SHOW_SPEECH_GESTURES = __UVI_OPENANI__;
export const SHOW_IDLE_ANIMATIONS = __UVI_IDLE_ANIMATIONS__;
export const HAS_ANIMATION_SETTINGS = SHOW_SPEECH_GESTURES || SHOW_IDLE_ANIMATIONS;

interface AnimationState {
  settings: Settings | null;
  saving: boolean;
  failed: boolean;
  bodyFailure: BodyFailure | null;
  /** Вычисляет только Home. Окно чата и скрытый канвас не держат расчёт. */
  receiver: 'home' | 'companion' | null;
  change: (key: Key, enabled: boolean) => Promise<void>;
}

export const useAvatarAnimationStore = create<AnimationState>((set, get) => ({
  settings: null,
  receiver: null,
  saving: false,
  failed: false,
  bodyFailure: null,
  change: async (key, enabled) => {
    const { settings, saving } = get();
    if (!settings || saving) return;
    set({ saving: true, failed: false });
    try {
      const updated = await window.electronSettings.setAvatarAnimation(
        settings.profileId,
        key,
        enabled,
      );
      set({ settings: updated, saving: false });
    } catch (err) {
      console.error('[AvatarAnimation] Could not update settings:', err);
      set({ failed: true, saving: false });
    }
  },
}));

// Один вызов на документ, вне React StrictMode. Обновление от Home может
// опередить ответ на get в компаньоне. Уже применённое значение не затираем.
export function initAnimationSettings(companion: boolean): void {
  const { getState, setState } = useAvatarAnimationStore;
  if (companion) {
    const off = window.electronSettings.onAvatarAnimationChanged((settings) => {
      setState({ settings, failed: false });
    });
    window.addEventListener('pagehide', off, { once: true });
  }
  void window.electronSettings
    .getAvatarAnimation()
    .then((settings) => {
      if (!getState().settings) setState({ settings });
    })
    .catch((err) => {
      console.error('[AvatarAnimation] Could not read settings:', err);
      if (!getState().settings) setState({ failed: true });
    });
}

/** Снимок для текущего экземпляра движка, без IPC и без копирования в кадре. */
export function getAnimationSettings(): Settings | null {
  return useAvatarAnimationStore.getState().settings;
}
