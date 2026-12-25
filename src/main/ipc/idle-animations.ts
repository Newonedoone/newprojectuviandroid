import { app, ipcMain, shell, type WebContents } from 'electron';
import { join } from 'node:path';
import type { IdleCommand, IdleEvent } from '../../preload/idle-animations';
import { ensureFolder, IdleCatalog, seedIdle } from '../idle-animations/catalog';
import { getBundledResourcesDir, getIdleAnimationsDir } from '../paths';
import { store } from '../store';
import { getMainWindow } from '../window';
import { getCompanionContents } from './companion';

// Единственный планировщик в Home. Компаньон получает только команду с ID,
// читает байты напрямую из main и сообщает о фактическом завершении.
export function registerIdleAnimationsHandlers(): void {
  const dir = getIdleAnimationsDir();
  const catalog = new IdleCatalog(dir);
  const home = (): WebContents | undefined => getMainWindow()?.webContents;
  const enabled = (): boolean => store.get('idleAnimationsEnabled') !== false;
  const seeded = store.get('seededIdleAnimationIds') ?? [];
  const ready = seedIdle(dir, join(getBundledResourcesDir(), 'animations', 'idle'), seeded)
    .then((ids) => {
      if (ids.length !== seeded.length) store.set('seededIdleAnimationIds', ids);
    })
    .catch(() => console.warn('[Idle] Could not initialize the idle folder'));

  app.once('will-quit', () => catalog.stop());
  ipcMain.handle('idle:open', async ({ sender }) => {
    if (sender !== home()) return false;
    await ready;
    await ensureFolder(dir);
    return (await shell.openPath(dir)) === '';
  });

  ipcMain.handle('idle:list', async ({ sender }) => {
    if (sender !== home()) return [];
    await ready;
    if (!enabled()) {
      catalog.stop();
      return [];
    }
    const entries = await catalog.list();
    if (enabled()) {
      catalog.watch((updated) => home()?.send('idle:changed', updated));
    }
    return entries;
  });

  ipcMain.handle('idle:read', async ({ sender }, id: string, version: string, confirm: boolean) => {
    if (sender !== home() && sender !== getCompanionContents()) return null;
    if (!enabled() || typeof id !== 'string' || typeof version !== 'string') return null;
    const bytes = await catalog.read(id, version);
    // Вторая сверка после асинхронного разбора. Байты второй раз по IPC не идут.
    return confirm === true ? !!bytes && enabled() : bytes;
  });

  ipcMain.on('idle:command', ({ sender }, cmd: IdleCommand) => {
    if (sender !== home() || typeof cmd?.token !== 'string') return;
    const target = getCompanionContents();
    if (cmd.type === 'cancel') {
      target?.send('idle:command', cmd);
    } else if (cmd.type === 'play' && target && enabled() && catalog.has(cmd.id, cmd.version)) {
      target.send('idle:command', cmd);
    } else {
      sender.send('idle:event', { type: 'ended', token: cmd.token });
    }
  });

  ipcMain.on('idle:event', ({ sender }, event: IdleEvent) => {
    if (sender !== getCompanionContents()) return;
    if (event?.type === 'availability') {
      if (typeof event.blocked !== 'boolean' || typeof event.lookAt !== 'boolean') return;
    } else if (
      !event ||
      !['started', 'ended', 'failed'].includes(event.type) ||
      typeof event.token !== 'string'
    ) {
      return;
    }
    home()?.send('idle:event', event);
  });
}
