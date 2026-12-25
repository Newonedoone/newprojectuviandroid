import type { Object3D } from 'three';
import { GestureLayer } from './gestures/layer';
import { bindPlayback } from './gestures/playback';
import type { Humanoid } from './gestures/rig';
import { useAvatarAnimationStore } from '../store/useAvatarAnimationStore';

// Один буфер на загруженный риг. При смене модели или закрытии окна
// старый экземпляр снимает свою подписку вместе с движком.
export function createBodyLayer(human: Humanoid, model: Object3D): GestureLayer {
  return new GestureLayer(
    human,
    (filter) => bindPlayback(filter, window.electronOpenAni!.onBlock),
    model,
  );
}

export function initOpenAni(companion: boolean): void {
  const api = window.electronOpenAni;
  if (!api) return;
  const off: Array<() => void> = [];
  const { getState, setState, subscribe } = useAvatarAnimationStore;
  if (!companion) {
    const update = (): void => {
      const { receiver, settings } = getState();
      if (settings) api.receiver(settings.profileId, receiver);
    };
    off.push(api.onFailure((bodyFailure) => setState({ bodyFailure })));
    off.push(
      subscribe((s, last) => {
        if (
          s.receiver !== last.receiver ||
          s.settings?.openAniGesturesEnabled !== last.settings?.openAniGesturesEnabled
        )
          update();
      }),
    );
    update();
  }
  window.addEventListener(
    'pagehide',
    () => {
      off.forEach((fn) => fn());
      const settings = getState().settings;
      if (!companion && settings) api.receiver(settings.profileId, null);
    },
    { once: true },
  );
}
