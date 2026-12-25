import type { BrowserWindow, Rectangle } from 'electron';
import type { SeatEdges, SeatProbe } from '../../preload/avatar-interaction';
import { windowCoordinate } from '../companion-drag';
import { attach, inspectSeat, seatEdges, type Seat, type WindowSurface } from './ledge';
import type { OpenWindowFeed, WindowFeed } from './windows';

interface Binding {
  id: number;
  feed: WindowFeed;
  moving: boolean;
  lastMoveSize?: number;
  seat?: Seat;
  edges?: SeatEdges;
  landing?: { start: number; delta: number };
  poll?: ReturnType<typeof setTimeout>;
  timeout?: ReturnType<typeof setTimeout>;
}

// Слой раскладки может ещё исчезать после выхода окна из системного переноса.
// Повторная проверка идёт с обычным опросом, без отдельного таймера.
const COVER_RESUME_MS = 200;

function validProbe(value: unknown, bounds: Rectangle): value is SeatProbe {
  if (!value || typeof value !== 'object') return false;
  const { x, y, halfWidth, above, below } = value as SeatProbe;
  return (
    [x, y, halfWidth, above, below].every(Number.isFinite) &&
    x >= 0 &&
    x < bounds.width &&
    y >= 0 &&
    y < bounds.height &&
    halfWidth > 0 &&
    halfWidth <= bounds.width / 2 &&
    above > 0 &&
    below > 0 &&
    above <= bounds.height &&
    below <= bounds.height
  );
}

// Единственная привязка на окно. Сама привязка служит маркером поколения:
// поздние строки, таймеры и завершение старого процесса не двигают новое окно.
export class SeatController {
  private point: SeatProbe | null = null;
  private binding?: Binding;

  constructor(
    private win: Pick<
      BrowserWindow,
      'getPosition' | 'setPosition' | 'getContentBounds' | 'isDestroyed'
    >,
    private areas: (fullDisplay: boolean) => Rectangle[],
    private open: OpenWindowFeed,
    private notify: (id: number | null, edges?: SeatEdges) => void,
    private checkPixels = false,
  ) {}

  get seated(): boolean {
    return !!this.binding?.seat;
  }

  get probe(): SeatProbe | null {
    return this.point;
  }

  setProbe(value: unknown): void {
    this.point =
      !this.win.isDestroyed() && validProbe(value, this.win.getContentBounds()) ? value : null;
    if (!this.point) this.detach();
  }

  detach(): void {
    const binding = this.binding;
    if (!binding) return;
    this.binding = undefined;
    clearTimeout(binding.poll);
    clearTimeout(binding.timeout);
    binding.feed.close();
    if (binding.seat && !this.win.isDestroyed()) this.notify(null);
  }

  drop(id: number): void {
    this.detach();
    if (!this.point || this.win.isDestroyed()) return;
    try {
      const feed = this.open(
        (windows) => this.receive(binding, windows),
        (reason) => this.fail(binding, reason),
      );
      const binding: Binding = { id, feed, moving: false };
      this.binding = binding;
      this.request(binding);
    } catch (error) {
      this.detach();
      console.warn('[Seat] Cannot start window helper:', error);
    }
  }

  private fail(binding: Binding, reason: string): void {
    if (binding !== this.binding) return;
    this.detach();
    console.warn('[Seat] Released window:', reason);
  }

  private request(binding: Binding): void {
    if (binding !== this.binding) return;
    binding.timeout = setTimeout(() => this.fail(binding, 'window helper timed out'), 2000);
    try {
      binding.feed.request(binding.seat?.id);
    } catch {
      this.fail(binding, 'window helper write failed');
    }
  }

  private receive(binding: Binding, windows: WindowSurface[]): void {
    if (binding !== this.binding || !binding.timeout) return;
    clearTimeout(binding.timeout);
    binding.timeout = undefined;
    const probe = this.point;
    if (!probe || this.win.isDestroyed()) return this.detach();
    const areas = this.areas(this.checkPixels && !!binding.seat);
    const [x, y] = this.win.getPosition();
    const now = performance.now();
    const first = !binding.seat;
    if (!binding.seat) {
      const point = { x: x + probe.x, y: y + probe.y };
      const seat = attach(windows, point, probe, areas, Math.min(56, probe.above * 0.22));
      if (!seat) return this.detach();
      binding.seat = seat;
    }
    const finishingMove =
      binding.lastMoveSize !== undefined && now - binding.lastMoveSize < COVER_RESUME_MS;
    const { point: edge, moving } = inspectSeat(
      windows,
      binding.seat,
      probe,
      areas,
      this.checkPixels,
      finishingMove,
    );
    if (!edge) return this.detach();
    if (moving) binding.lastMoveSize = now;
    if (first) {
      binding.landing = { start: now, delta: y + probe.y - edge.y };
      this.notify(binding.id);
    }
    // Убираем перепад между точкой отпускания и краем за время сгиба ног.
    if (binding.landing) {
      const t = Math.min(1, (now - binding.landing.start) / 260);
      edge.y += binding.landing.delta * (1 - t * t * (3 - 2 * t));
      if (t >= 1) binding.landing = undefined;
    }
    const left = windowCoordinate(edge.x - probe.x);
    const top = windowCoordinate(edge.y - probe.y);
    const moved = left !== x || top !== y;
    if (moved) {
      try {
        this.win.setPosition(left, top);
      } catch {
        return this.fail(binding, 'cannot move companion');
      }
    }
    if (this.checkPixels && !first) {
      const display = areas.find(
        (a) => edge.x >= a.x && edge.x < a.x + a.width && edge.y >= a.y && edge.y < a.y + a.height,
      );
      if (display) {
        const edges = seatEdges(this.win.getContentBounds(), display);
        if (binding.edges?.top !== edges.top || binding.edges?.bottom !== edges.bottom) {
          binding.edges = edges;
          this.notify(binding.id, edges);
        }
      }
    }
    // Два соседних ответа WindowServer иногда видят один и тот же кадр.
    // Возвращаемся к редкому опросу после двух совпадений подряд.
    const active = moved || !!binding.landing;
    const delay = active || binding.moving ? 16 : 65;
    binding.moving = active;
    binding.poll = setTimeout(() => this.request(binding), delay);
  }
}
