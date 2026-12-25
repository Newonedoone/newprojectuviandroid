import type { Point, Rectangle, Size } from 'electron';
import { resizeEdge } from '../preload/avatar-interaction';

// В XWayland Mutter и KWin удерживают обычное окно в рабочей области
// при setPosition. Панели можно выводить за край вместе с прозрачными полями.
export function needsCompanionDock(xwayland: boolean, env: NodeJS.ProcessEnv): boolean {
  if (!xwayland) return false;
  const desktop = env.XDG_CURRENT_DESKTOP || env.XDG_SESSION_DESKTOP || '';
  return desktop
    .toLowerCase()
    .split(':')
    .some((name) => name === 'gnome' || name === 'kde' || name === 'plasma');
}

// Для панели обрабатываем ресайз сами. Проецируем движение мыши
// на диагональ исходного кадра или на одну ось при захвате стороны.
// Противоположный угол либо середина противоположной стороны неподвижны.
export function startDockResize(
  bounds: Rectangle,
  press: Point,
  home: Size,
  minScale: number,
  maxScale: number,
): ((pointer: Point) => Rectangle) | undefined {
  const { x, y, width, height } = bounds;
  const edge = resizeEdge(press.x, press.y, width, height);
  if (!edge) return;
  const vx = edge.dx * home.width;
  const vy = edge.dy * home.height;
  const originX = x + press.x;
  const originY = y + press.y;
  const initialScale =
    (width * home.width + height * home.height) / (home.width ** 2 + home.height ** 2);
  return (pointer) => {
    const delta = ((pointer.x - originX) * vx + (pointer.y - originY) * vy) / (vx * vx + vy * vy);
    const scale = Math.max(minScale, Math.min(maxScale, initialScale + delta));
    const w = Math.round(home.width * scale);
    const h = Math.round(home.height * scale);
    return {
      x: x + Math.round(((width - w) * (1 - edge.dx)) / 2),
      y: y + Math.round(((height - h) * (1 - edge.dy)) / 2),
      width: w,
      height: h,
    };
  };
}
