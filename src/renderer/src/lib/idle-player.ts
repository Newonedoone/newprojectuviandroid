import type { IdleCommand, IdleEvent } from '../../../preload/idle-animations';
import type { AvatarEngine } from './avatar-engine';

type Source = Pick<typeof window.electronIdleAnimations, 'read' | 'confirm'>;
type Player = Pick<
  AvatarEngine,
  'observeIdleAvailability' | 'playIdleAnimation' | 'stopIdleAnimation'
>;

// Одинаковый приёмник у обоих движков. Своих часов нет. Снятие команды
// во время IPC или разбора сразу завершает запрос, после старта ждём onEnd.
export function bindIdlePlayer(
  engine: Player,
  source: Source,
  report: (event: IdleEvent) => void,
): { command: (cmd: IdleCommand) => void; dispose: () => void } {
  let pending: string | null = null;
  let disposed = false;

  function cancel(token?: string): void {
    if (pending && (!token || token === pending)) {
      const cancelled = pending;
      pending = null;
      report({ type: 'ended', token: cancelled });
    }
    engine.stopIdleAnimation(token);
  }

  engine.observeIdleAvailability((blocked, lookAt) => {
    report({ type: 'availability', blocked, lookAt });
    if (blocked) cancel();
  });

  async function play({
    token,
    id,
    version,
  }: Extract<IdleCommand, { type: 'play' }>): Promise<void> {
    pending = token;
    const current = (): boolean => !disposed && pending === token;
    try {
      const bytes = await source.read(id, version);
      if (!current()) return;
      const started =
        bytes &&
        (await engine.playIdleAnimation(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          {
            token,
            id,
            version,
            current,
            confirm: () => source.confirm(id, version),
            onEnd: () => {
              if (!disposed) report({ type: 'ended', token });
            },
          },
        ));
      if (!current()) return;
      pending = null;
      report({ type: started ? 'started' : 'ended', token });
    } catch {
      if (!current()) return;
      pending = null;
      console.warn('[Idle] Failed to load clip version', version.slice(0, 12));
      report({ type: 'failed', token });
    }
  }

  return {
    command(cmd) {
      if (cmd.type === 'cancel') cancel(cmd.token);
      else if (!disposed) void play(cmd);
    },
    dispose() {
      disposed = true;
      engine.observeIdleAvailability(undefined);
      cancel();
    },
  };
}
