import { app, ipcMain } from 'electron';
import { join } from 'node:path';
import type { BodyBlock, BodyFailure, BodyReceiver } from '../../preload/openani';
import { BodyExecutor } from '../openani/executor';
import { getBundledResourcesDir } from '../paths';
import { getActiveProfileId } from '../profiles/registry';
import { store } from '../store';
import { getMainWindow } from '../window';
import { getCompanionContents } from './companion';

// При переходе между окнами загрузка тяжёлой VRM может занять больше 5 с.
const NO_RECEIVER_TIMEOUT_MS = 10_000;

let executor: BodyExecutor | undefined;
let receiver: BodyReceiver = null;
let failure: BodyFailure | null = null;
let suspend: NodeJS.Timeout | undefined;

function output(block: BodyBlock | null): void {
  if (!receiver) return;
  const target = receiver === 'home' ? getMainWindow()?.webContents : getCompanionContents();
  if (target && !target.isDestroyed()) target.send('openAni:block', block);
}

function report(reason: BodyFailure | null): void {
  failure = reason;
  if (reason) {
    console.warn('[OpenANI] Speech gestures unavailable:', reason);
    executor = undefined;
  }
  const home = getMainWindow()?.webContents;
  if (home && !home.isDestroyed()) home.send('openAni:failure', reason);
}

export function resetOpenAni(): void {
  clearTimeout(suspend);
  executor?.stop();
  executor = undefined;
  receiver = failure = null;
}

function update(next: BodyReceiver, retry: boolean): void {
  clearTimeout(suspend);
  if (receiver !== next) output(null);
  receiver = next;
  if (store.get('openAniGesturesEnabled') === false) {
    resetOpenAni();
    report(null);
    return;
  }
  if (failure && !retry) return;
  if (retry) report(null);
  if (!next) {
    // Расчёт останавливается сразу. При короткой передаче между окнами
    // сохраняем текущий поток и прогретые графы. Долгое скрытие освобождает их.
    executor?.show(false);
    suspend = setTimeout(resetOpenAni, NO_RECEIVER_TIMEOUT_MS);
    return;
  }
  if (executor) return executor.show(true);
  try {
    executor = new BodyExecutor(output, report);
    const override = !app.isPackaged && process.env.UVI_OPENANI_DIR;
    executor.start(override || join(getBundledResourcesDir(), 'openani'));
  } catch {
    executor?.stop();
    report('load');
  }
}

export function registerOpenAniHandlers(): void {
  app.on('before-quit', resetOpenAni);
  ipcMain.on(
    'openAni:receiver',
    ({ sender, senderFrame }, profileId: unknown, next: unknown, retry: unknown) => {
      if (
        sender !== getMainWindow()?.webContents ||
        senderFrame !== sender.mainFrame ||
        profileId !== getActiveProfileId() ||
        typeof retry !== 'boolean' ||
        (next !== null && next !== 'home' && next !== 'companion')
      )
        return;
      update(next, retry);
    },
  );
}
