import type { BrowserWindow, Point, Rectangle } from 'electron';
import type { CompanionCursor } from '../preload/api/companion';
import { RESIZE_EDGE_DIP } from '../preload/avatar-interaction';
import type { InputRegion } from './x11-region';

export function isWaylandSession(env: NodeJS.ProcessEnv): boolean {
  return !!env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland';
}

// На нативном Wayland нельзя опрашивать глобальную позицию. Явный x11
// в сеансе Wayland означает запуск с XWayland.
export function supportsCursorTracking(
  platform: NodeJS.Platform,
  ozonePlatform: string,
  env: NodeJS.ProcessEnv,
): boolean {
  if (platform !== 'linux' || ozonePlatform === 'x11') return true;
  return ozonePlatform !== 'wayland' && !isWaylandSession(env);
}

type LocalPoint = Omit<CompanionCursor, 'id' | 'at'>;

// И точка экрана, и границы контента заданы в DIP. В renderer уходит только
// позиция внутри компаньона, в том числе на дисплеях с отрицательным началом.
export function localCursor(point: Point, bounds: Rectangle): LocalPoint | null {
  const { width, height } = bounds;
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  return { x, y, width, height };
}

const POLL_MS = 16;
const HIT_TIMEOUT_MS = 250;

function onEdge(p: Point, size: Pick<Rectangle, 'width' | 'height'>): boolean {
  return Math.min(p.x, p.y, size.width - 1 - p.x, size.height - 1 - p.y) < RESIZE_EDGE_DIP;
}

// Во время системного перемещения положение окна и курсора обновляется
// несинхронно. До конца захвата проверку альфы приостанавливаем.
export class CompanionCursorControl {
  private region?: InputRegion;
  private timer?: ReturnType<typeof setInterval>;
  private ready = false;
  private ignored = false;
  private nextId = 0;
  private last: CompanionCursor | null = null;
  private hitUntil = 0;
  private capture?: 'native' | { onMouseUp: (point: Point) => void };
  private stationaryPoint?: Point;
  private lastMotion = 0;

  constructor(
    private readonly win: BrowserWindow,
    private readonly readPoint: (() => Point) | null,
    private clickThrough: boolean,
    private resizable: boolean,
    openRegion?: (fallback: () => void) => InputRegion,
  ) {
    this.apply();
    if (!readPoint) return;
    this.region = openRegion?.(() => {
      // После отказа утилиты на окне могла остаться произвольная область.
      this.region = undefined;
      this.ignored = false;
      this.refresh();
    });
    win.webContents.ipc.on('companion:cursorHit', (event, id: unknown, hit: unknown) => {
      if (win.isDestroyed() || event.senderFrame !== win.webContents.mainFrame) return;
      if (!this.last || id !== this.last.id || typeof hit !== 'boolean') return;
      this.hitUntil = hit ? performance.now() + HIT_TIMEOUT_MS : 0;
      this.apply();
    });
    win.webContents.on('render-process-gone', () => this.setReady(false));
    win.webContents.on('did-start-loading', () => this.setReady(false));
    win.once('closed', () => this.setReady(false));

    win.on('will-move', this.hold);
    win.on('will-resize', this.hold);
    win.on('move', this.geometryChanged);
    win.on('resize', this.geometryChanged);
    win.on('resized', this.release);
    // В macOS moved приходит на каждом move. На Windows это конец движения.
    if (process.platform === 'win32') win.on('moved', this.release);
    win.webContents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.button === 'left' && mouse.type === 'mouseDown') this.hold();
      if (mouse.button === 'left' && mouse.type === 'mouseUp') {
        // На macOS при быстром отпускании после mouseUp страница иногда
        // получает только lostpointercapture. Это уже штатное завершение.
        if (typeof this.capture === 'object') this.capture.onMouseUp(mouse);
        else this.release();
      }
      if (
        mouse.type === 'mouseMove' &&
        mouse.button !== 'left' &&
        (mouse.movementX || mouse.movementY)
      ) {
        this.release();
      }
    });
  }

  setReady(value: boolean): void {
    this.ready = value;
    this.refresh();
  }

  setClickThrough(value: boolean): void {
    this.clickThrough = value;
    this.refresh();
  }

  setResizable(value: boolean): void {
    this.resizable = value;
    if (this.region) this.refresh();
    if (this.timer && !this.capture) this.sample();
  }

  // В зоне no-drag указатель удерживает страница. В отличие от системного
  // переноса движение при стоящем окне здесь штатно. Возвращаем адресное
  // завершение для pointerup и отмены, запоздалый вызов старого жеста безопасен.
  capturePointer(point: Point, onMouseUp: (point: Point) => void): (() => void) | undefined {
    if ((!this.timer && !this.region) || this.ignored || typeof this.capture === 'object') return;
    if (this.resizable && onEdge(point, this.win.getContentBounds())) return;
    const release = (): void => {
      if (this.capture !== gesture) return;
      this.capture = undefined;
      this.sample();
    };
    const gesture = {
      onMouseUp: (end: Point): void => {
        release();
        onMouseUp(end);
      },
    };
    this.capture = gesture;
    this.clearPoint();
    return release;
  }

  private refresh(): void {
    if (this.region) {
      // X-сервер уже направляет события по силуэту. Глобальный опрос до
      // захвата не нужен, повторный setIgnoreMouseEvents стёр бы ShapeInput.
      this.ignored = !this.ready || this.clickThrough;
      if (this.ignored) this.capture = undefined;
      this.region.update(!this.ignored, this.resizable ? RESIZE_EDGE_DIP : 0);
      return;
    }
    if (!this.ready || !this.readPoint || this.clickThrough) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.capture = undefined;
      this.clearPoint();
    } else if (!this.timer) {
      this.timer = setInterval(this.sample, POLL_MS);
      this.sample();
    }
    this.apply();
  }

  // В режиме опроса только здесь меняется приём мыши. Полные сквозные клики
  // важнее захвата, края ресайза и любых запоздалых результатов renderer.
  private apply(): void {
    const p = this.last;
    const edge = p && this.resizable && onEdge(p, p);
    const ignore =
      this.clickThrough ||
      (!!this.readPoint && !this.capture && !edge && this.hitUntil <= performance.now());
    if (ignore === this.ignored || this.win.isDestroyed()) return;
    this.ignored = ignore;
    this.win.setIgnoreMouseEvents(ignore);
  }

  private clearPoint(): void {
    this.hitUntil = 0;
    if (!this.last) return;
    this.last = null;
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send('companion:cursor', null);
    }
  }

  private hold = (): void => {
    if (!this.timer || this.ignored || typeof this.capture === 'object') return;
    this.capture = 'native';
    this.lastMotion = performance.now();
    this.stationaryPoint = undefined;
    this.clearPoint();
  };

  private geometryChanged = (): void => {
    if (!this.timer) return;
    // В X11 нет will-move / will-resize. На macOS и Windows обычный setBounds
    // при сбросе размера не должен сам по себе начинать захват.
    if (this.capture || (process.platform === 'linux' && !this.ignored)) {
      this.hold();
    } else {
      this.clearPoint();
      this.sample();
    }
  };

  private release = (): void => {
    if (this.capture !== 'native') return;
    this.capture = undefined;
    this.sample();
  };

  private sample = (): void => {
    if (!this.timer || !this.readPoint || typeof this.capture === 'object') return;
    if (this.win.isDestroyed() || this.win.webContents.isDestroyed()) return this.setReady(false);
    const point = this.readPoint();
    if (this.capture === 'native') {
      // Системная drag-зона может забрать mouseUp. Пауза с зажатой
      // кнопкой захват не снимает. Ждём движения мыши при стоящем окне.
      this.stationaryPoint ??= point;
      if (performance.now() - this.lastMotion < 3 * POLL_MS) return;
      if (point.x === this.stationaryPoint.x && point.y === this.stationaryPoint.y) return;
      this.capture = undefined;
    }
    const p = localCursor(point, this.win.getContentBounds());
    const last = this.last;
    if (!p) {
      this.clearPoint();
    } else if (
      !last ||
      p.x !== last.x ||
      p.y !== last.y ||
      p.width !== last.width ||
      p.height !== last.height
    ) {
      if (last && (p.width !== last.width || p.height !== last.height)) this.clearPoint();
      // Не держать захват по старой точке при скачке за пределы прочитанного участка.
      this.hitUntil = Math.min(this.hitUntil, performance.now() + POLL_MS);
      this.last = { ...p, id: ++this.nextId };
      if (process.platform === 'linux') this.last.at = Date.now();
      this.win.webContents.send('companion:cursor', this.last);
    }
    this.apply();
  };
}
