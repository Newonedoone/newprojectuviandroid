import type { WebGLRenderer } from 'three';

// Смена размера буфера очищает уже нарисованный кадр. ResizeObserver
// только помечает размер устаревшим, а apply вызывается перед отрисовкой.
export class AvatarViewport {
  private dirty = true;
  private width = 0;
  private height = 0;
  private pixelRatio = 0;

  constructor(
    private readonly container: Pick<HTMLElement, 'clientWidth' | 'clientHeight'>,
    private readonly renderer: Pick<WebGLRenderer, 'setDrawingBufferSize'>,
  ) {}

  invalidate(): void {
    this.dirty = true;
  }

  // Возвращает пропорции для камеры только при смене размера в CSS-пикселях.
  // При переносе на другой дисплей может измениться одна лишь плотность.
  apply(pixelRatio: number): number | undefined {
    if (!this.dirty && this.pixelRatio === pixelRatio) return undefined;
    this.dirty = false;
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return undefined;

    const resized = width !== this.width || height !== this.height;
    if (!resized && this.pixelRatio === pixelRatio) return undefined;
    this.renderer.setDrawingBufferSize(width, height, pixelRatio);
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    return resized ? width / height : undefined;
  }
}
