import type { AvatarEngineOptions } from '@renderer/lib/avatar-engine';
import { alphaSpans, FrameAlphaReader } from '@renderer/lib/frame-alpha';
import type { AvatarPicker, Grab } from '@renderer/lib/interaction/picker';
import type { ScreenPoint } from '@renderer/lib/interaction/target';

type CursorListener = Parameters<typeof window.electronCompanion.onCursor>[0];
type CompanionCursor = NonNullable<Parameters<CursorListener>[0]>;

interface CursorObserver {
  onAfterRender: NonNullable<AvatarEngineOptions['onAfterRender']>;
  pick: (point: ScreenPoint) => Grab | null;
  dispose: () => void;
}

// Новую точку сразу проверяем на последнем кадре и уточняем на каждом
// следующем, даже если мышь не двигается, а аватар меняет позу.
export function observeCursor(container: HTMLElement, picker?: AvatarPicker): CursorObserver {
  let reader: FrameAlphaReader | undefined;
  let cursor: CompanionCursor | null = null;
  let measured: CompanionCursor | null = null;
  let samples = 0;
  let totalMs = 0;
  let maxMs = 0;
  let reportTimer: number | undefined;
  let lastSent = 0;
  let lastHit = false;
  let alphaFrame = 0;
  let regionId: number | null = null;
  let nextRegion = 0;

  // Отсчёт от первого наблюдения новой позиции в main до готовности альфы.
  // Повторные кадры неподвижной мыши в замер задержки не попадают.
  function report(): void {
    reportTimer = undefined;
    if (!samples) return;
    console.info(
      `[Companion] Cursor auto: samples=${samples} mean=${(totalMs / samples).toFixed(1)}ms max=${maxMs}ms`,
    );
    samples = totalMs = maxMs = 0;
  }

  function reset(): void {
    reader?.dispose();
    reader = undefined;
    alphaFrame = 0;
    measured = null;
  }

  function invalidate(): void {
    reset();
    picker?.dispose();
  }

  const offRegion = window.electronCompanion.onRegionRequest((id) => {
    reset();
    regionId = id;
    nextRegion = 0;
  });

  function publish(point: CompanionCursor): void {
    const alpha = reader?.alphaAt(point);
    if (alpha === undefined) return;
    const hit = alpha > 16;
    if (point !== measured && point.at !== undefined) {
      const delay = Date.now() - point.at;
      samples++;
      totalMs += delay;
      maxMs = Math.max(delay, maxMs);
      reportTimer ??= window.setTimeout(report, 5000);
    }
    // Подтверждаем неподвижное попадание, чтобы при остановке рендера
    // main смог отпустить мышь по таймауту. Для фона подтверждения не нужны.
    const now = performance.now();
    if (point !== measured || hit !== lastHit || (hit && now - lastSent >= 100)) {
      window.electronCompanion.reportCursorHit(point.id, hit);
      lastSent = now;
      lastHit = hit;
    }
    measured = point;
  }

  const off = window.electronCompanion.onCursor((next) => {
    // При mouseDown main снимает наблюдение за курсором до прихода pointerdown.
    // Оставляем готовую альфу до следующего кадра для сверки с позой нажатия.
    const resized = next && (next.width !== cursor?.width || next.height !== cursor?.height);
    if (resized || (!next && !picker)) reset();
    cursor = next;
    if (next) publish(next);
  });
  container.addEventListener('webglcontextlost', invalidate, true);

  const onAfterRender: CursorObserver['onAfterRender'] = (gl, camera, human, renderer, model) => {
    const frame = picker?.show(
      renderer,
      model,
      camera,
      human,
      container.clientWidth,
      container.clientHeight,
    );
    if (regionId !== null && 'fenceSync' in gl) {
      const now = performance.now();
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (now < nextRegion || !width || !height) return;
      nextRegion = now + 50;
      const id = regionId;
      const columns = Math.min(768, Math.ceil(width / 2));
      const rows = Math.min(768, Math.ceil(height / 2));
      reader ??= new FrameAlphaReader(gl);
      reader.readMask(columns, rows, (rgba) => {
        if (regionId !== id || performance.now() - now > 250) return;
        const spans = alphaSpans(rgba, columns, rows, width, height);
        window.electronCompanion.reportRegion({ id, width, height, spans });
      });
      return;
    }
    const point = cursor;
    if (!point) {
      if (reader) reset();
      return;
    }
    if (!('fenceSync' in gl)) return;
    reader ??= new FrameAlphaReader(gl);
    reader.read(point, () => {
      alphaFrame = frame ?? 0;
      if (cursor) publish(cursor);
    });
  };

  function pick(point: ScreenPoint): Grab | null {
    if (!picker) return null;
    const width = container.clientWidth;
    const height = container.clientHeight;
    const alpha = reader?.alphaAt({ ...point, width, height });
    return picker.pick(point, width, height, alphaFrame, alpha, regionId !== null);
  }

  function dispose(): void {
    off();
    offRegion();
    container.removeEventListener('webglcontextlost', invalidate, true);
    invalidate();
    window.clearTimeout(reportTimer);
    report();
  }

  return { onAfterRender, pick, dispose };
}
