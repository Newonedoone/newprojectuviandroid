import { ipcRenderer } from 'electron';

// Положение/масштаб модели на Home (persist в electron-store на стороне main).
export interface AvatarTransform {
  rotationX: number;
  rotationY: number;
  scale: number;
  offsetY: number;
}

export const avatarApi = {
  getTransform: () => ipcRenderer.invoke('avatar:getTransform') as Promise<AvatarTransform | null>,
  setTransform: (transform: AvatarTransform) =>
    ipcRenderer.invoke('avatar:setTransform', transform) as Promise<void>,
};

export type AvatarApi = typeof avatarApi;
