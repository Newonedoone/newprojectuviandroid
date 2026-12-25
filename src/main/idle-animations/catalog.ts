import { createHash } from 'node:crypto';
import { constants, watch, type FSWatcher, type Stats } from 'node:fs';
import { copyFile, lstat, mkdir, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { IdleEntry } from '../../preload/idle-animations';
import { MAX_IDLE_BYTES, validIdleVrma } from './validate';

const STARTERS = [
  {
    id: 'weight-shift',
    file: 'Uvi-WeightShift.vrma',
    weight: 4,
    cooldownSec: [35, 80],
    requiresLookAt: false,
  },
  {
    id: 'wrist-glance',
    file: 'Uvi-WristGlance-v3.vrma',
    weight: 1,
    cooldownSec: [180, 360],
    requiresLookAt: true,
  },
] as const;

function hash(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function describe(file: string, version: string): IdleEntry {
  const starter = STARTERS.find((item) => item.file === file);
  if (!starter) {
    return { id: hash(file), version, weight: 2, cooldownSec: [60, 120], requiresLookAt: false };
  }
  const { id, weight, cooldownSec, requiresLookAt } = starter;
  return { id, version, weight, cooldownSec, requiresLookAt };
}

export async function ensureFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid idle folder');
}

export async function seedIdle(
  dir: string,
  source: string,
  processed: readonly string[],
): Promise<string[]> {
  await ensureFolder(dir);
  const ids = new Set(processed);
  for (const { id, file } of STARTERS) {
    if (ids.has(id)) continue;
    try {
      await copyFile(join(source, file), join(dir, file), constants.COPYFILE_EXCL);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        console.warn('[Idle] Could not seed', id);
        continue;
      }
    }
    ids.add(id);
  }
  return [...ids];
}

function stamp(s: Stats): string {
  return [s.dev, s.ino, s.size, s.ctimeMs, s.mtimeMs].join('/');
}

async function signature(file: string): Promise<string | null> {
  const s = await lstat(file);
  return s.isFile() && s.size >= 28 && s.size <= MAX_IDLE_BYTES ? stamp(s) : null;
}

// Нельзя перейти по ссылке или дочитать растущий файл сверх лимита. Проверяем
// тот же inode до/после чтения, в том числе при замене через rename.
async function readStable(file: string, expected: string): Promise<Buffer | null> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stamp(stat) !== expected) return null;
    const data = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(data, 0, stat.size, 0);
    return bytesRead === stat.size && (await signature(file)) === expected ? data : null;
  } finally {
    await handle.close();
  }
}

interface Cached {
  file: string;
  stamp: string;
  entry: IdleEntry | null;
}

export class IdleCatalog {
  private cache = new Map<string, Cached>();
  private current = new Map<string, Cached>();
  private watcher?: FSWatcher;
  private debounce?: NodeJS.Timeout;
  private scanning?: Promise<IdleEntry[]>;

  constructor(private readonly dir: string) {}

  stop(): void {
    this.watcher?.close();
    this.watcher = undefined;
    clearTimeout(this.debounce);
  }

  watch(changed: (entries: IdleEntry[]) => void): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.dir, { persistent: false }, (_event, file) => {
        if (file) this.cache.delete(file);
        else this.cache.clear();
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          void this.list()
            .then(changed)
            .catch(() => this.stop());
        }, 400);
      });
      this.watcher.on('error', () => this.stop());
    } catch {
      // На файловых системах без watch остаётся сверка перед выбором.
      this.stop();
    }
  }

  list(): Promise<IdleEntry[]> {
    this.scanning ??= this.scan().finally(() => {
      this.scanning = undefined;
    });
    return this.scanning;
  }

  private async scan(): Promise<IdleEntry[]> {
    await ensureFolder(this.dir);
    const files = await readdir(this.dir, { withFileTypes: true });
    const next = new Map<string, Cached>();
    const current = new Map<string, Cached>();
    const entries: IdleEntry[] = [];
    for (const { name: file } of files.filter((f) => f.isFile())) {
      if (!/^[^.~].*\.vrma$/i.test(file) || /(?:~|\.(tmp|temp|part|partial))\.vrma$/i.test(file))
        continue;
      const path = join(this.dir, file);
      try {
        const key = await signature(path);
        if (!key) continue;
        let item = this.cache.get(file);
        if (item?.stamp !== key) {
          const data = await readStable(path, key);
          if (!data) continue;
          const entry = validIdleVrma(data) ? describe(file, hash(data)) : null;
          item = { file, stamp: key, entry };
        }
        next.set(file, item);
        if (item.entry) {
          current.set(item.entry.id, item);
          entries.push(item.entry);
        }
      } catch {
        // Удаление, блокировка или копирование одного файла не мешает остальным.
      }
    }
    this.cache = next;
    this.current = current;
    return entries;
  }

  has(id: string, version: string): boolean {
    return typeof version === 'string' && this.current.get(id)?.entry?.version === version;
  }

  async read(id: string, version: string): Promise<Uint8Array | null> {
    const item = this.current.get(id);
    if (!item || !this.has(id, version)) return null;
    try {
      if (!(await lstat(this.dir)).isDirectory()) return null;
      const path = join(this.dir, item.file);
      if ((await signature(path)) !== item.stamp) return null;
      const bytes = await readStable(path, item.stamp);
      if (bytes && hash(bytes) === version && this.has(id, version)) return bytes;
      this.cache.delete(item.file);
    } catch {
      // Следующее сканирование подхватит изменившийся каталог.
    }
    return null;
  }
}
