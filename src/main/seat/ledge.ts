import type { Point, Rectangle } from 'electron';
import type { SeatEdges, SeatProbe } from '../../preload/avatar-interaction';

export interface WindowSurface extends Rectangle {
  id: number;
  normal: boolean;
  macSystemLayer?: boolean;
  inMoveSize?: boolean;
}

export interface Seat {
  id: number;
  offset: number;
}

type Shape = Pick<SeatProbe, 'halfWidth' | 'above' | 'below'>;

// Геометрия в экранных DIP. Список уже упорядочен от передних окон к задним.
// Размеры нужны для проверки свободного места под видимую часть персонажа.
function exposed(
  windows: WindowSurface[],
  index: number,
  x: number,
  shape: Shape,
  areas: Rectangle[],
  deferCover = false,
): boolean {
  const edge = windows[index];
  if (!edge.normal || edge.height < 32) return false;
  const left = x - shape.halfWidth;
  const right = x + shape.halfWidth;
  if (left < edge.x || right > edge.x + edge.width) return false;
  const display = areas.find(
    (area) =>
      left >= area.x &&
      right <= area.x + area.width &&
      edge.y - shape.above >= area.y &&
      edge.y + shape.below <= area.y + area.height,
  );
  if (!display) return false;
  if (deferCover) return true;
  for (let i = 0; i < index; i++) {
    const front = windows[i];
    // macOS может сообщать о прозрачном слое поверх всего дисплея
    // с alpha=1 (на стенде — level 20). Он закрыл бы каждую точку.
    // Обычное развёрнутое окно по-прежнему перекрывает нижние окна.
    if (
      front.macSystemLayer &&
      front.x <= display.x &&
      front.y <= display.y &&
      front.x + front.width >= display.x + display.width &&
      front.y + front.height >= display.y + display.height
    )
      continue;
    if (
      front.x < right &&
      front.x + front.width > left &&
      front.y <= edge.y &&
      front.y + front.height > edge.y
    )
      return false;
  }
  return true;
}

// Выбираем окно только при отпускании. При одинаковой дистанции остаётся переднее.
export function attach(
  windows: WindowSurface[],
  point: Point,
  shape: Shape,
  areas: Rectangle[],
  tolerance: number,
): Seat | null {
  let nearest: Seat | null = null;
  let distance = Infinity;
  for (const [i, edge] of windows.entries()) {
    const dy = Math.abs(edge.y - point.y);
    if (dy > tolerance || dy >= distance || !exposed(windows, i, point.x, shape, areas)) continue;
    nearest = { id: edge.id, offset: point.x - edge.x };
    distance = dy;
  }
  return nearest;
}

// В Windows после посадки вертикальные границы проверяем по видимым пикселям.
// В main на дисплее должна оставаться сама опора. Полный рост при первой
// посадке, перекрытия и горизонтальные границы проверяем как раньше.
export function seatEdges(bounds: Rectangle, display: Rectangle): SeatEdges {
  const top = display.y - bounds.y;
  const bottom = top + display.height;
  return {
    top: top >= 0 && top < bounds.height ? top : undefined,
    bottom: bottom > 0 && bottom <= bounds.height ? bottom : undefined,
  };
}

// Новый соседний край не подхватываем автоматически. У сжатого окна сдвигаем
// точку внутрь, сохраняя исходное смещение на случай обратного расширения.
export function inspectSeat(
  windows: WindowSurface[],
  seat: Seat,
  shape: Shape,
  areas: Rectangle[],
  checkPixels: boolean,
  finishingMove = false,
): { point: Point | null; moving: boolean } {
  const i = windows.findIndex((w) => w.id === seat.id);
  if (i < 0) return { point: null, moving: false };
  const edge = windows[i];
  const x = edge.x + Math.min(seat.offset, edge.width - shape.halfWidth);
  const required = checkPixels ? { halfWidth: shape.halfWidth, above: 0, below: 1 } : shape;
  // Snap в Windows появляется поверх заголовка во время переноса. Отложить
  // можно только проверку перекрытия и только у уже выбранного HWND.
  const moving = edge.inMoveSize === true;
  const visible = exposed(windows, i, x, required, areas, moving || finishingMove);
  return { point: visible ? { x, y: edge.y } : null, moving };
}

export function follow(
  windows: WindowSurface[],
  seat: Seat,
  shape: Shape,
  areas: Rectangle[],
  checkPixels = false,
): Point | null {
  return inspectSeat(windows, seat, shape, areas, checkPixels).point;
}
