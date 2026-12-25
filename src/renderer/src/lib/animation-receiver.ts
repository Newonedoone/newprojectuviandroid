import { initIdlePlayback } from './idle-playback';
import { SHOW_IDLE_ANIMATIONS, useAvatarAnimationStore } from '../store/useAvatarAnimationStore';
import { useAssistantStore } from '../store/useAssistantStore';
import { useAvatarStore } from '../store/useAvatarStore';
import { useCompanionStore } from '../store/useCompanionStore';
import { useProfilesStore } from '../store/useProfilesStore';

// Координатор живёт в документе Home и переживает размонтирование страницы.
// В процессе передачи управления между окнами получателя нет. Готовность
// движка независима от настроек и, в дальнейшем, готовности графов OpenANI.
function updateReceiver(): void {
  const { active, busy, modelState } = useCompanionStore.getState();
  const { surface, loading, error } = useAvatarStore.getState();
  const blocked =
    busy || useProfilesStore.getState().switching || useAssistantStore.getState().suspended;
  const homeReady = surface === 'mounted' && !document.hidden && !loading && !error;
  const ready = active ? modelState === 'ready' : homeReady;
  const receiver = blocked || !ready ? null : active ? 'companion' : 'home';
  if (receiver !== useAvatarAnimationStore.getState().receiver) {
    useAvatarAnimationStore.setState({ receiver });
  }
}

export function initAnimationReceiver(): void {
  const off = [
    useAvatarStore.subscribe(updateReceiver),
    useCompanionStore.subscribe(updateReceiver),
    useAssistantStore.subscribe((s, prev) => {
      if (s.suspended !== prev.suspended) updateReceiver();
    }),
    useProfilesStore.subscribe(updateReceiver),
  ];
  if (SHOW_IDLE_ANIMATIONS) off.push(initIdlePlayback());
  document.addEventListener('visibilitychange', updateReceiver);
  window.addEventListener(
    'pagehide',
    () => {
      document.removeEventListener('visibilitychange', updateReceiver);
      off.forEach((unsubscribe) => unsubscribe());
      useAvatarAnimationStore.setState({ receiver: null });
    },
    { once: true },
  );
  updateReceiver();
}
