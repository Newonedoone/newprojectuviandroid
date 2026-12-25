import { ipcMain } from 'electron';
import { store, AvatarTransform } from '../store';

// Валидация на границе IPC: persist'им только конечные числа, чтобы битый
// payload не «отравил» electron-store (NaN/Infinity не сериализуются в JSON).
function isValidTransform(value: unknown): value is AvatarTransform {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return (['rotationX', 'rotationY', 'scale', 'offsetY'] as const).every(
    (key) => typeof t[key] === 'number' && Number.isFinite(t[key]),
  );
}

export function registerAvatarHandlers(): void {
  // IPC положения модели: renderer сохраняет transform из режима редактирования,
  // main персистит его в electron-store (как и тему) и отдаёт при старте.
  ipcMain.handle('avatar:getTransform', (): AvatarTransform | null => {
    return store.get('avatarTransform') ?? null;
  });

  ipcMain.handle('avatar:setTransform', (_event, transform: unknown) => {
    if (!isValidTransform(transform)) return;
    store.set('avatarTransform', {
      rotationX: transform.rotationX,
      rotationY: transform.rotationY,
      scale: transform.scale,
      offsetY: transform.offsetY,
    });
  });
}
