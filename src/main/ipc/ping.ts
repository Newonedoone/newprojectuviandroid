import { ipcMain } from 'electron';

export function registerPingHandler(): void {
  ipcMain.on('ping', () => {
    console.log('pong');
  });
}
