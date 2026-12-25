import type { BrowserWindow, Rectangle, Screen, Size } from 'electron';

// ScreenWin::DIPToScreenRect округляет обе границы наружу. При 125% ширина
// 800 DIP даёт то 1000, то 1001 px в зависимости от x. Для 801 DIP всегда
// получается 1002 px. Выбираем ближайшую длину с минимальной ненулевой
// дробной частью в пикселях. Координату курсора при этом не квантуем.
function stableLength(length: number, scale: number): number {
  switch (scale % 1) {
    case 0.25:
      return 4 * Math.floor(length / 4) + 1;
    case 0.5:
      return 2 * Math.floor(length / 2) + 1;
    case 0.75:
      return Math.max(1, 4 * Math.floor((length + 2) / 4) - 1);
    default:
      return length;
  }
}

export function windowsCompanionSize(size: Size, scale: number): Size {
  return {
    width: stableLength(size.width, scale),
    height: stableLength(size.height, scale),
  };
}

type MovingWindow = Pick<
  BrowserWindow,
  'getPosition' | 'getContentBounds' | 'isDestroyed' | 'setBounds'
>;

// Electron 39 реализует setPosition через SetBounds(position, GetSize()).
// Повторное чтение округлённого размера на каждом шаге раздувает окно.
// Один исходный размер в DIP для всех захватов, посадки и смены дисплея.
export class WindowsCompanionPosition {
  constructor(
    private win: MovingWindow,
    private size: Size,
    private scaleAt: (bounds: Rectangle) => number,
  ) {}

  isDestroyed(): boolean {
    return this.win.isDestroyed();
  }

  getPosition(): number[] {
    return this.win.getPosition();
  }

  getContentBounds(): Rectangle {
    return this.win.getContentBounds();
  }

  rememberSize(size: Size): void {
    this.size = size;
  }

  setPosition(x: number, y: number): void {
    const { width, height } = this.size;
    const scale = this.scaleAt({ x, y, width, height });
    this.win.setBounds({ x, y, ...windowsCompanionSize(this.size, scale) });
  }
}

export function bindWindowsCompanionPosition(
  win: BrowserWindow,
  screen: Pick<Screen, 'getDisplayMatching'>,
  size: Size,
  saveScale?: () => void,
): WindowsCompanionPosition {
  const position = new WindowsCompanionPosition(
    win,
    size,
    (bounds) => screen.getDisplayMatching(bounds).scaleFactor,
  );
  // Только will-resize отмечает ручное изменение размера. Перемещения
  // между экранами и программные setBounds не меняют опорный размер.
  let resizing = false;
  win.on('will-resize', () => {
    resizing = true;
  });
  win.on('resized', () => {
    if (!resizing || win.isDestroyed()) return;
    resizing = false;
    const [width, height] = win.getContentSize();
    position.rememberSize({ width, height });
    saveScale?.();
  });
  return position;
}
