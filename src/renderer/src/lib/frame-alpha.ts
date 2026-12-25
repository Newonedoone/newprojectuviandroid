/** Координаты относительно верхнего левого угла всего кадра. */
interface FramePoint {
  x: number;
  y: number;
  width: number;
  height: number;
}

// У WebGL начало внизу слева. Реальный буфер учитывает и плотность дисплея,
// и ограничение pixelRatio в движке. Масштаб окна уже учтён в размере кадра.
export function framePixel(
  point: FramePoint,
  width: number,
  height: number,
): { x: number; y: number } | null {
  if (width <= 0 || height <= 0 || point.width <= 0 || point.height <= 0) return null;
  const x = Math.floor((point.x * width) / point.width);
  const y = height - 1 - Math.floor((point.y * height) / point.height);
  return x >= 0 && x < width && y >= 0 && y < height ? { x, y } : null;
}

// Между двумя отрисовками мышь успевает уйти за край квадрата 129×129.
// Оставляем запас на ускорение и ожидание GPU, только по ходу движения.
// Проверяем всегда фактическую точку. Прогноз задаёт лишь границы чтения.
const READ_SIDE = 129;
const MAX_EXTRA = 896;

export function readArea(
  pixel: { x: number; y: number },
  previous: { x: number; y: number } | undefined,
  frameWidth: number,
  frameHeight: number,
): FramePoint {
  const delta = (n: number): number => Math.max(-MAX_EXTRA, Math.min(MAX_EXTRA, n * 4));
  const dx = previous ? delta(pixel.x - previous.x) : 0;
  const dy = previous ? delta(pixel.y - previous.y) : 0;
  const width = Math.min(frameWidth, READ_SIDE + Math.abs(dx));
  const height = Math.min(frameHeight, READ_SIDE + Math.abs(dy));
  const radius = Math.floor(READ_SIDE / 2);
  const left = pixel.x - radius + Math.min(dx, 0);
  const bottom = pixel.y - radius + Math.min(dy, 0);
  return {
    x: Math.max(0, Math.min(left, frameWidth - width)),
    y: Math.max(0, Math.min(bottom, frameHeight - height)),
    width,
    height,
  };
}

// Строки WebGL идут снизу вверх. Каждый просвет разделяет отрезки,
// иначе, например, пространство между ногами тоже перехватывало бы клики.
export function alphaSpans(
  rgba: Uint8Array,
  columns: number,
  rows: number,
  width: number,
  height: number,
): Uint16Array {
  const spans: number[] = [];
  for (let y = 0; y < rows; y++) {
    const start = (rows - 1 - y) * columns;
    const top = Math.round((y * height) / rows);
    const bottom = Math.round(((y + 1) * height) / rows);
    let left = -1;
    for (let x = 0; x <= columns; x++) {
      if (x < columns && rgba[(start + x) * 4 + 3] > 16) {
        if (left < 0) left = x;
      } else if (left >= 0) {
        spans.push(
          Math.round((left * width) / columns),
          top,
          Math.round((x * width) / columns),
          bottom,
        );
        if (spans.length === 8192 * 4) return new Uint16Array(spans);
        left = -1;
      }
    }
  }
  return new Uint16Array(spans);
}

// Читаем участок уже нарисованного кадра. Пока GPU занят, предыдущий участок
// остаётся доступен для проверки новой точки. На IPC сами пиксели не уходят.
export class FrameAlphaReader {
  private rgba = new Uint8Array(0);
  private previous?: { x: number; y: number };
  private buffer: WebGLBuffer | null = null;
  private sync: WebGLSync | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private area?: FramePoint;
  private frameWidth = 0;
  private frameHeight = 0;
  private frameTime = 0;
  private resolved?: ColorBuffer;
  private reduced?: ColorBuffer;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  alphaAt(point: FramePoint): number | undefined {
    const area = this.area;
    if (!area || performance.now() - this.frameTime > 100) return;
    const pixel = framePixel(point, this.frameWidth, this.frameHeight);
    if (!pixel) return;
    const x = pixel.x - area.x;
    const y = pixel.y - area.y;
    if (x < 0 || y < 0 || x >= area.width || y >= area.height) return;
    return this.rgba[(y * area.width + x) * 4 + 3];
  }

  read(point: FramePoint, onResult: () => void): void {
    const gl = this.gl;
    if (this.sync || gl.isContextLost()) return;
    const frameWidth = gl.drawingBufferWidth;
    const frameHeight = gl.drawingBufferHeight;
    const pixel = framePixel(point, frameWidth, frameHeight);
    if (!pixel) return;
    const frameTime = performance.now();
    const sameSize = frameWidth === this.frameWidth && frameHeight === this.frameHeight;
    const area = readArea(pixel, sameSize ? this.previous : undefined, frameWidth, frameHeight);
    this.readPixels(area, () => {
      this.area = area;
      this.previous = pixel;
      this.frameWidth = frameWidth;
      this.frameHeight = frameHeight;
      this.frameTime = frameTime;
      onResult();
    });
  }

  // Отдельный экземпляр для посадки. Смотрим одну строку уже отрисованной
  // модели. Субтитры, уголки и фон рабочего стола в WebGL не попадают.
  readRow(y: number, onHit: () => void): void {
    const gl = this.gl;
    const width = gl.drawingBufferWidth;
    if (this.sync || !width || y < 0 || y >= gl.drawingBufferHeight || gl.isContextLost()) return;
    this.readPixels({ x: 0, y, width, height: 1 }, () => {
      for (let i = 3; i < width * 4; i += 4) {
        if (this.rgba[i] > 16) return onHit();
      }
    });
  }

  // X-сервер должен знать силуэт ещё до первого события мыши. Уменьшаем
  // уже показанный кадр на GPU. При MSAA сначала снимаем сглаживание 1:1,
  // поскольку совмещать его с изменением размеров в одном blit нельзя.
  readMask(width: number, height: number, onResult: (rgba: Uint8Array) => void): void {
    const gl = this.gl;
    if (this.sync || gl.isContextLost()) return;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!w || !h) return;
    try {
      if (gl.getContextAttributes()?.antialias) {
        this.resolved ??= new ColorBuffer(gl);
        this.resolved.copy(w, h, w, h);
      }
      this.reduced ??= new ColorBuffer(gl);
      this.reduced.copy(w, h, width, height);
      this.readPixels({ x: 0, y: 0, width, height }, () => onResult(this.rgba));
    } finally {
      // onAfterRender вызывается на основном буфере канваса.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  private readPixels(area: FramePoint, onResult: () => void): void {
    const gl = this.gl;
    const { x, y, width, height } = area;
    const bytes = width * height * 4;
    const capacity = Math.min(
      (READ_SIDE + MAX_EXTRA) ** 2 * 4,
      Math.max(bytes, this.rgba.byteLength * 2),
    );
    if (!this.buffer) {
      this.buffer = gl.createBuffer();
      if (!this.buffer) return;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    if (bytes > this.rgba.byteLength) {
      gl.bufferData(gl.PIXEL_PACK_BUFFER, capacity, gl.STREAM_READ);
    }
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    this.sync = sync;
    gl.flush();

    // Проверяем готовность уже после возврата в цикл событий. Нулевой таймаут
    // clientWaitSync не задерживает анимацию в ожидании GPU.
    const finish = (): void => {
      if (this.sync !== sync) return;
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) {
        this.timer = setTimeout(finish, 4);
        return;
      }
      this.cancel();
      if (status === gl.WAIT_FAILED || gl.isContextLost()) return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
      // Прежний участок нужен до готовности нового. Увеличиваем массив
      // только теперь, а копируем ровно столько, сколько занимает новый участок.
      if (bytes > this.rgba.byteLength) this.rgba = new Uint8Array(capacity);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.rgba, 0, bytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      onResult();
    };
    this.timer = setTimeout(finish, 4);
  }

  private cancel(): void {
    clearTimeout(this.timer);
    if (this.sync) this.gl.deleteSync(this.sync);
    this.sync = null;
  }

  dispose(): void {
    this.cancel();
    this.area = undefined;
    this.gl.deleteBuffer(this.buffer);
    this.buffer = null;
    this.resolved?.dispose();
    this.reduced?.dispose();
  }
}

class ColorBuffer {
  private target: WebGLFramebuffer;
  private color: WebGLRenderbuffer;
  private width = 0;
  private height = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.target = gl.createFramebuffer();
    this.color = gl.createRenderbuffer();
  }

  copy(w: number, h: number, width: number, height: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.target);
    if (this.width !== width || this.height !== height) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.color);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.framebufferRenderbuffer(
        gl.DRAW_FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.RENDERBUFFER,
        this.color,
      );
      this.width = width;
      this.height = height;
    }
    const filter = w === width && h === height ? gl.NEAREST : gl.LINEAR;
    gl.blitFramebuffer(0, 0, w, h, 0, 0, width, height, gl.COLOR_BUFFER_BIT, filter);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.target);
  }

  dispose(): void {
    this.gl.deleteRenderbuffer(this.color);
    this.gl.deleteFramebuffer(this.target);
  }
}
