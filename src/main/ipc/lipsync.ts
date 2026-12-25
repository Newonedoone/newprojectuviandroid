import { app, ipcMain } from 'electron';
import type { LipBlock, LipReceiver } from '../../preload/lipsync';
import { getActiveProfileId } from '../profiles/registry';
import { speechFeed } from '../speech/feed';
import { MouthStream } from '../speech/mouth';
import { getMainWindow } from '../window';
import { getCompanionContents } from './companion';

let receiver: LipReceiver = null;
let stream: MouthStream | undefined;
let unsubscribe: (() => void) | undefined;
let suspend: NodeJS.Timeout | undefined;

function output(block: LipBlock | null): void {
  if (!receiver) return;
  const target = receiver === 'home' ? getMainWindow()?.webContents : getCompanionContents();
  if (target && !target.isDestroyed()) target.send('lipSync:block', block);
}

export function resetLipSync(): void {
  clearTimeout(suspend);
  unsubscribe?.();
  unsubscribe = undefined;
  stream?.dispose();
  stream = undefined;
  receiver = null;
}

export function registerLipSyncHandlers(): void {
  app.on('before-quit', resetLipSync);
  ipcMain.on('lipSync:receiver', ({ sender, senderFrame }, profile: string, next: LipReceiver) => {
    if (
      sender !== getMainWindow()?.webContents ||
      senderFrame !== sender.mainFrame ||
      profile !== getActiveProfileId() ||
      (next !== null && next !== 'home' && next !== 'companion')
    )
      return;
    clearTimeout(suspend);
    if (receiver !== next) output(null);
    receiver = next;
    if (!next) {
      // При передаче между окнами сохраняем остаток текущей реплики.
      if (stream) {
        stream.show(false);
        suspend = setTimeout(resetLipSync, 5000);
      }
      return;
    }
    if (!stream) {
      stream = new MouthStream(output);
      unsubscribe = speechFeed.subscribe('mouth', stream.receive);
    }
    stream.show(true);
  });
}
