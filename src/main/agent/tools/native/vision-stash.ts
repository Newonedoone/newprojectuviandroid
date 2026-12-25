// ============================================
// VISION STASH — отложенные картинки для prepareStep
// ============================================
// Общий стэш картинок текущего хода: toolCallId → картинка для подкладки в следующий
// шаг. OpenAI-совместимый провайдер НЕ принимает изображение в роли `tool`, поэтому
// vision-инструменты (take_screenshot, read_image) не возвращают картинку результатом —
// кладут её сюда и отдают короткий текст, а loop.ts (visionPrepareStep) ПЕРЕД следующим
// шагом подкладывает её как user-сообщение (image-часть). Эфемерно: в response.messages/
// контекст/персист сессии base64 НЕ попадает. Стэш чистится в начале каждого хода.
//
// Раньше стэш жил в screenshot.ts (под скриншоты); вынесен сюда, чтобы переиспользовать
// для read_image (картинки-файлы) — единый путь доставки изображений модели.

import type { NativeImage } from 'electron';

/** Отложенная картинка: base64 + MIME + подпись для подкладываемого user-сообщения. */
export interface PendingImage {
  data: string;
  mediaType: string;
  /** Подпись («Screenshot of the current screen:», «Image file "x.png":»). */
  label: string;
}

// Даунскейл для vision: предел длинной стороны (стоимость токенов у мультимодальных
// моделей считается от разрешения) + качество JPEG. Общие значения для всех источников
// картинок (read_image, clipboard_read). take_screenshot ужимает раньше (thumbnailSize).
const MAX_EDGE = 1568;
const JPEG_QUALITY = 85;

const pending = new Map<string, PendingImage>();

/** Положить картинку в стэш под id вызова (зовут vision-инструменты). */
export function stashImage(toolCallId: string, image: PendingImage): void {
  pending.set(toolCallId, image);
}

/** Текущий стэш (читает loop.ts в visionPrepareStep). */
export function takePendingImages(): Map<string, PendingImage> {
  return pending;
}

/** Очистить стэш (в начале каждого хода). */
export function clearPendingImages(): void {
  pending.clear();
}

/**
 * Даунскейл до MAX_EDGE + JPEG-кодирование картинки для vision-модели — общий путь ВСЕХ
 * источников изображений: vision-инструменты (через stashNativeImage ниже) и входящие фото
 * мессенджеров (там без стэша, картинка идёт image-частью user-сообщения).
 */
export function encodeImageForVision(img: NativeImage): {
  data: string;
  mediaType: string;
  size: { width: number; height: number };
} {
  const { width, height } = img.getSize();
  const longest = Math.max(width, height);
  const scaled =
    longest > MAX_EDGE
      ? img.resize({
          width: Math.round(width * (MAX_EDGE / longest)),
          height: Math.round(height * (MAX_EDGE / longest)),
        })
      : img;
  return {
    data: scaled.toJPEG(JPEG_QUALITY).toString('base64'),
    mediaType: 'image/jpeg',
    size: scaled.getSize(),
  };
}

/**
 * Положить НативныйImage в стэш с даунскейлом до MAX_EDGE и JPEG-кодированием —
 * единый путь для read_image (картинка-файл) и clipboard_read (картинка из буфера).
 * Возвращает итоговый размер (для ответа модели). Картинку забирает prepareStep.
 */
export function stashNativeImage(
  toolCallId: string,
  img: NativeImage,
  label: string,
): { width: number; height: number } {
  const { data, mediaType, size } = encodeImageForVision(img);
  stashImage(toolCallId, { data, mediaType, label });
  return size;
}
