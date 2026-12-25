import type { IdleCommand, IdleEntry, IdleEvent } from '../../../preload/idle-animations';

export type Receiver = 'home' | 'companion';
interface Host {
  list(): Promise<IdleEntry[]>;
  send(target: Receiver, command: IdleCommand): void;
  now(): number;
  random(): number;
  after(ms: number, fn: () => void): () => void;
}

interface Run {
  token: string;
  entry: IdleEntry;
  started: boolean;
  cancelled: boolean;
}

// Только Home. Нет привязки к React, FPS, окну с моделью или часам звукового устройства.
export class IdleScheduler {
  private target: Receiver | null = null;
  private free = false;
  private lookAt = false;
  private generation = 0;
  private run: Run | null = null;
  private stopTimer?: () => void;
  private waitingForFiles = false;
  private lastId?: string;
  private cooldown = new Map<string, number>();
  private failed = new Map<string, string>();

  constructor(private readonly host: Host) {}

  update(target: Receiver | null, free: boolean, lookAt: boolean): void {
    this.lookAt = lookAt;
    free = free && target !== null;
    if (target === this.target && free === this.free) return;
    this.generation++;
    this.clearTimer();
    this.free = free;
    const previous = this.target;
    this.target = target;
    if (this.run && previous) {
      const run = this.run;
      if (previous !== target) {
        // Уничтоженное окно уже не сможет прислать ended.
        if (run.started) this.remember(run.entry);
        this.run = null;
      }
      if (!run.cancelled) {
        run.cancelled = true;
        this.host.send(previous, { type: 'cancel', token: run.token });
      }
    }
    if (previous !== target) this.failed.clear();
    if (free) this.schedule(this.delay(12, 30));
  }

  changed(entries: IdleEntry[]): void {
    const run = this.run;
    if (run && !run.started && !run.cancelled && this.target) {
      if (!entries.some((e) => e.id === run.entry.id && e.version === run.entry.version)) {
        run.cancelled = true;
        this.host.send(this.target, { type: 'cancel', token: run.token });
      }
    } else if (this.waitingForFiles) {
      this.schedule(this.delay(1, 3));
    }
  }

  event(event: Exclude<IdleEvent, { type: 'availability' }>): void {
    const run = this.run;
    if (!run || run.token !== event.token) return;
    this.clearTimer();
    if (event.type === 'started') {
      run.started = true;
      return;
    }
    this.run = null;
    if (event.type === 'failed') this.failed.set(run.entry.id, run.entry.version);
    if (run.started) this.remember(run.entry);
    // Время конца приходит из cleanupClip, включая досрочное затухание.
    this.schedule(run.started ? this.delay(20, 50) : this.delay(1, 3));
  }

  private remember(entry: IdleEntry): void {
    this.lastId = entry.id;
    this.cooldown.set(entry.id, this.host.now() + this.delay(...entry.cooldownSec));
  }

  private delay(min: number, max: number): number {
    return 1000 * (min + (max - min) * this.host.random());
  }

  private clearTimer(): void {
    this.stopTimer?.();
    this.stopTimer = undefined;
    this.waitingForFiles = false;
  }

  private schedule(ms: number, waitingForFiles = false): void {
    if (!this.free || this.run || (this.stopTimer && !this.waitingForFiles)) return;
    this.clearTimer();
    this.waitingForFiles = waitingForFiles;
    const due = this.host.now() + ms;
    this.stopTimer = this.host.after(ms, () => {
      this.clearTimer();
      // После сна компьютера не догоняем пропущенные запуски.
      if (Math.abs(this.host.now() - due) > 3000) this.schedule(this.delay(12, 30));
      else void this.choose(this.generation);
    });
  }

  private async choose(generation: number): Promise<void> {
    let entries: IdleEntry[];
    try {
      entries = await this.host.list();
    } catch {
      if (generation === this.generation) this.schedule(30000, true);
      return;
    }
    if (generation !== this.generation || !this.free || !this.target || this.run) return;
    const now = this.host.now();
    const ids = new Set(entries.map((e) => e.id));
    for (const id of this.failed.keys()) if (!ids.has(id)) this.failed.delete(id);
    for (const [id, until] of this.cooldown) if (until <= now) this.cooldown.delete(id);

    let next = Infinity;
    let total = 0;
    const candidates: { entry: IdleEntry; threshold: number }[] = [];
    for (const entry of entries) {
      if (entry.requiresLookAt && !this.lookAt) continue;
      if (this.failed.get(entry.id) === entry.version) continue;
      const due = this.cooldown.get(entry.id) ?? 0;
      if (due > now) {
        next = Math.min(next, due);
        continue;
      }
      total += entry.weight * (entry.id === this.lastId ? 0.35 : 1);
      candidates.push({ entry, threshold: total });
    }
    if (!candidates.length) {
      // Пустая папка тоже перепроверяется, если ОС потеряла событие watch.
      this.schedule(Math.min(30000, next - now + this.delay(1, 3)), true);
      return;
    }
    const draw = this.host.random() * total;
    const { entry } = candidates.find((candidate) => draw < candidate.threshold)!;
    const token = String(++this.generation);
    this.run = { entry, token, started: false, cancelled: false };
    const target = this.target;
    // Защита от потери ответа при загрузке. Длительность клипа таймер не ограничивает.
    this.stopTimer = this.host.after(10000, () => {
      this.host.send(target, { type: 'cancel', token });
      this.event({ type: 'ended', token });
    });
    this.host.send(target, { type: 'play', token, id: entry.id, version: entry.version });
  }
}
