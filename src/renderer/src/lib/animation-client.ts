// ============================================
// ANIMATION CLIENT — renderer-приёмник VRMA-клипов (домен `animations:`)
// ============================================
// Мост между push-каналом main (`animations:play|stop`) и движком аватара текущего
// окна. Окно может держать движок в двух местах (Home-синглтон useAvatarStore или
// локальный движок окна-компаньона), поэтому клиент принимает НЕСКОЛЬКО целей-
// геттеров и играет на первом живом движке не на паузе. В каждом окне свой
// инстанс модуля — цели разных окон не пересекаются.
//
// Протокол ack (зеркало src/main/ipc/animations.ts): на play — 'playing' после
// успешного старта клипа, 'hidden' если движка нет/на паузе, 'error' при сбое;
// на stop — 'stopped' если было что останавливать, иначе 'none'.

import type { AvatarEngine } from './avatar-engine';
import { playAnimationMusic, stopAnimationMusic } from './animation-music';

type EngineGetter = () => AvatarEngine | null;

const targets = new Set<EngineGetter>();
let subscribed = false;

// Живой движок для воспроизведения: не задиспожен и не на паузе (пауза = аватар
// не виден, играть бессмысленно — окно ответит 'hidden').
function resolvePlayableEngine(): AvatarEngine | null {
  for (const getter of targets) {
    const engine = getter();
    if (engine && !engine.isPaused()) return engine;
  }
  return null;
}

// Для остановки пауза не важна: клип мог остаться активным на скрытом Home
// (замороженный rAF) — фейд-аут корректно доиграет при возобновлении.
function resolveStoppableEngine(): AvatarEngine | null {
  for (const getter of targets) {
    const engine = getter();
    if (engine && engine.getActiveClipName() !== null) return engine;
  }
  return null;
}

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;

  window.electronAnimations.attach().catch((err) => {
    console.error('[AnimationClient] Failed to subscribe window to animations:', err);
  });

  window.electronAnimations.onPlay(async ({ requestId, name, bytes, music, repeat }) => {
    const engine = resolvePlayableEngine();
    if (!engine) {
      window.electronAnimations.ack(requestId, 'hidden');
      return;
    }
    // mp3-сопровождение (опционально): стартует вместе с клипом, глушится его
    // onEnd-колбэком (затухание/стоп/вытеснение/смена модели — ровно один раз).
    // Новый play в animation-music сам заменяет предыдущий трек, а stop по
    // устаревшему handle — no-op, поэтому гонки вытеснения безопасны. Повтор клипа
    // (repeat) на музыку не влияет: трек играет один раз.
    const musicHandle = music ? playAnimationMusic(music) : null;
    try {
      // Срез в чистый ArrayBuffer (Uint8Array из IPC может сидеть в общем буфере).
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      await engine.playAnimation(buffer, {
        name,
        repeat,
        onEnd: musicHandle !== null ? () => stopAnimationMusic(musicHandle) : undefined,
      });
      window.electronAnimations.ack(requestId, 'playing');
    } catch (err) {
      if (musicHandle !== null) stopAnimationMusic(musicHandle);
      console.error('[AnimationClient] Clip failed to start:', err);
      window.electronAnimations.ack(
        requestId,
        'error',
        err instanceof Error ? err.message : String(err),
      );
    }
  });

  window.electronAnimations.onStop(({ requestId }) => {
    const engine = resolveStoppableEngine();
    if (!engine) {
      window.electronAnimations.ack(requestId, 'none');
      return;
    }
    engine.stopAnimation();
    window.electronAnimations.ack(requestId, 'stopped');
  });
}

/**
 * Зарегистрировать источник движка как цель для анимаций. Первый вызов подписывает
 * окно на канал (`animations:attach`). Возвращает функцию отписки цели (подписка
 * окна остаётся — отвечать 'hidden' дешевле, чем гонять attach/detach).
 */
export function registerAnimationTarget(getter: EngineGetter): () => void {
  targets.add(getter);
  ensureSubscribed();
  return () => {
    targets.delete(getter);
  };
}
