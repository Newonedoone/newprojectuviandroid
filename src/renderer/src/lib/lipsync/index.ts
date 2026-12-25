import type { AvatarAudioProvider } from '../avatar-engine';
import { useAvatarAnimationStore } from '../../store/useAvatarAnimationStore';
import { LipPlayback } from './playback';

const playback = new LipPlayback();

export function readLipWeights(audio: AvatarAudioProvider): Float32Array | null {
  const time = audio.getSpeechPosition?.() ?? null;
  // Если во время начала реплики не было подписчика, работает System 1.
  if (!time && !playback.block && audio.isRealAudio()) return null;
  return playback.read(time);
}

export function initLipSync(companion: boolean): void {
  const api = window.electronLipSync;
  const { getState, subscribe } = useAvatarAnimationStore;
  const offBlock = api.onBlock((block) => {
    playback.block = block;
  });
  function update(): void {
    const { receiver, settings } = getState();
    if (settings) api.receiver(settings.profileId, receiver);
  }
  const offReceiver =
    !companion &&
    subscribe((s, p) => {
      if (s.receiver !== p.receiver || s.settings?.profileId !== p.settings?.profileId) update();
    });
  if (!companion) update();
  window.addEventListener(
    'pagehide',
    () => {
      offBlock();
      if (offReceiver) {
        offReceiver();
        const settings = getState().settings;
        if (settings) api.receiver(settings.profileId, null);
      }
    },
    { once: true },
  );
}
