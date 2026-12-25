// Единая точка загрузки текущего аватара в движок. Раньше здесь жила константа
// DEFAULT_MODEL_URL (один renderer-ассет); теперь источник истины «какая модель
// грузится» — выбранный аватар в каталоге (selectedAvatarId в electron-store).
// Байты .vrm приходят из main через IPC (avatars:getFile) и оборачиваются в File
// — движок умеет грузить File (gltfLoader.parse). Так одинаково работает и в dev
// (http), и в проде (file://), без правок CSP/протоколов.
//
// Используется и Home-стором (useAvatarStore), и окном-компаньоном (pages/Companion)
// — чтобы в обоих местах грузился один и тот же выбранный аватар.

import type { AvatarEngine } from './avatar-engine';

/** Загрузить в движок аватар по известному id (байты из main через IPC). */
export async function loadAvatarById(
  engine: AvatarEngine,
  id: string,
  isCurrent?: () => boolean,
): Promise<void> {
  const bytes = await window.electronAvatars.getFile(id);
  // Токен внутри loadModel начинает действовать лишь после IPC. За время
  // чтения мог смениться выбор или сам движок (Home → компаньон → Home).
  if (isCurrent && !isCurrent()) return;
  // Срез в чистый ArrayBuffer: тип Uint8Array<ArrayBufferLike> из IPC не подходит
  // под BlobPart напрямую (TS strict), а File/Blob всё равно копирует данные.
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const file = new File([buffer], `${id}.vrm`, { type: 'model/gltf-binary' });
  await engine.loadModel(file);
}

/**
 * Загрузить в движок текущий выбранный аватар. Возвращает id загруженной модели.
 * Бросает, если каталог пуст (selectedAvatarId не резолвится) — вызывающий
 * гасит/показывает ошибку через колбэки движка. Используется окном-компаньоном;
 * Home-стор резолвит id сам (нужен для сверки) и зовёт loadAvatarById.
 */
export async function loadSelectedAvatar(engine: AvatarEngine): Promise<string> {
  const id = await window.electronAvatars.getSelected();
  if (!id) throw new Error('No avatar available to load');
  await loadAvatarById(engine, id);
  return id;
}
