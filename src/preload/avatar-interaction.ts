// Контракт, общий для main, preload и renderer. Сторона принадлежит аватару.
export const LIMBS = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const;
const targets = ['carry', ...LIMBS] as const;
export type AvatarInteraction = (typeof targets)[number];

export function isAvatarInteraction(value: unknown): value is AvatarInteraction {
  return targets.some((target) => target === value);
}

export type AvatarInput =
  | { type: 'down'; id: number; target: AvatarInteraction; x: number; y: number; silent: boolean }
  | { type: 'resize'; id: number; x: number; y: number }
  | { type: 'move' | 'silence'; id: number }
  | { type: 'finish'; id: number; released?: boolean }
  | { type: 'pull'; id: number; x: number; y: number };

export type AvatarCommand =
  | { type: 'move'; id: number; dx: number }
  | { type: 'seat'; id: number | null; edges?: SeatEdges }
  | { type: 'finish'; id: number };
export const PULL_THRESHOLD = 4;

// В XWayland ширина полосы для мыши, курсор страницы и проверка main
// должны совпадать. Отрицательная сторона — левая или верхняя.
export const RESIZE_EDGE_DIP = 5;

export function resizeEdge(
  x: number,
  y: number,
  width: number,
  height: number,
): { dx: number; dy: number } | null {
  const side = (p: number, length: number): number =>
    p < RESIZE_EDGE_DIP ? -1 : p >= length - RESIZE_EDGE_DIP ? 1 : 0;
  const dx = side(x, width);
  const dy = side(y, height);
  return dx || dy ? { dx, dy } : null;
}

// Строки у верхней и нижней границ дисплея в локальных DIP компаньона.
// Отсутствующая строка находится за пределами кадра.
export interface SeatEdges {
  top?: number;
  bottom?: number;
}

// Проекция точки опоры и минимального места для модели в DIP кадра.
export interface SeatProbe {
  x: number;
  y: number;
  halfWidth: number;
  above: number;
  below: number;
}
