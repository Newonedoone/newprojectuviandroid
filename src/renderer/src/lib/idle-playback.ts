import type { IdleEvent } from '../../../preload/idle-animations';
import { isConversationBusy, useAssistantStore } from '../store/useAssistantStore';
import { useAvatarAnimationStore } from '../store/useAvatarAnimationStore';
import { getAvatarEngine, useAvatarStore } from '../store/useAvatarStore';
import { getUserAttention, isSpeaking, onAudioActivity } from './audio-bus';
import { bindIdlePlayer } from './idle-player';
import { IdleScheduler, type Receiver } from './idle-scheduler';

export function initIdlePlayback(): () => void {
  const api = window.electronIdleAnimations;
  const availability = {
    home: { blocked: true, lookAt: false },
    companion: { blocked: true, lookAt: false },
  };
  let engine = getAvatarEngine();
  let player: ReturnType<typeof bindIdlePlayer> | undefined;
  let enabled: boolean | undefined;
  const scheduler = new IdleScheduler({
    list: () => api.list(),
    send(target, cmd) {
      if (target === 'companion') api.command(cmd);
      else player?.command(cmd);
    },
    now: Date.now,
    random: Math.random,
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
  });

  function update(): void {
    const { receiver, settings } = useAvatarAnimationStore.getState();
    if (settings && settings.idleAnimationsEnabled !== enabled) {
      enabled = settings.idleAnimationsEnabled;
      // Старт, повторное включение или снятие наблюдателя в main.
      void api.list().catch(() => console.warn('[Idle] Folder unavailable'));
    }
    const target = enabled ? receiver : null;
    const status = target && availability[target];
    const free = !isConversationBusy() && !isSpeaking() && getUserAttention() === 'none';
    scheduler.update(target, free && !status?.blocked, !!status?.lookAt);
  }

  function report(target: Receiver, event: IdleEvent): void {
    if (event.type === 'availability') {
      availability[target] = event;
      update();
    } else scheduler.event(event);
  }

  function bindHome(): void {
    const next = getAvatarEngine();
    if (next === engine && player) return;
    player?.dispose();
    engine = next;
    player = engine ? bindIdlePlayer(engine, api, (e) => report('home', e)) : undefined;
  }

  const off = [
    useAvatarStore.subscribe(bindHome),
    useAvatarAnimationStore.subscribe(update),
    useAssistantStore.subscribe((s, prev) => {
      if (s.busy !== prev.busy || s.micState !== prev.micState) update();
    }),
    onAudioActivity(update),
    api.onEvent((event) => report('companion', event)),
    api.onChanged((entries) => scheduler.changed(entries)),
  ];
  bindHome();
  update();
  return () => {
    off.forEach((unsubscribe) => unsubscribe());
    scheduler.update(null, false, false);
    player?.dispose();
  };
}
