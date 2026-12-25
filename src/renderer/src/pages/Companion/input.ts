import {
  type AvatarCommand,
  type AvatarInput,
  type SeatEdges,
  resizeEdge,
} from '../../../../preload/avatar-interaction';
import { FrameAlphaReader } from '../../lib/frame-alpha';
import type { InteractionLayer } from '../../lib/interaction/layer';
import type { Grab } from '../../lib/interaction/picker';
import type { ScreenPoint } from '../../lib/interaction/target';

interface PointerHost {
  pick(point: ScreenPoint): Grab | null;
  explicit(): boolean;
  layer(): InteractionLayer | undefined;
  resizeEnabled?(): boolean;
  input(event: AvatarInput): void;
  onInput(callback: (command: AvatarCommand) => void): () => void;
}

export function bindCompanionInput(
  root: HTMLElement,
  host: PointerHost,
): {
  syncClip(): void;
  checkSeatEdges(gl: WebGLRenderingContext | WebGL2RenderingContext): void;
  dispose(): void;
} {
  let sequence = 0;
  let held: { id: number; pointer: number; grab: Grab | 'resize'; silent: boolean } | undefined;
  let edges: SeatEdges | undefined;
  let reader: FrameAlphaReader | undefined;
  let checkBottom = false;
  let nextCheck = 0;

  function clearEdges(): void {
    edges = undefined;
    reader?.dispose();
    reader = undefined;
  }

  function checkSeatEdges(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    if (!edges || !host.layer()?.seatSettled || !('fenceSync' in gl)) return;
    // Новое положение проверяем на ближайшем кадре. Пока окно стоит,
    // достаточно изредка проверять покачивание головы и ног.
    const now = performance.now();
    if (now < nextCheck) return;
    const height = root.clientHeight;
    if (!height) return;
    const { top, bottom } = edges;
    // У высокого окна оба края могут попасть в кадр. Чередуем их.
    checkBottom = bottom !== undefined && (top === undefined || !checkBottom);
    const side = checkBottom ? 'bottom' : 'top';
    const limit = edges[side];
    if (limit === undefined) return;
    nextCheck = now + 100;
    const h = gl.drawingBufferHeight;
    const row = checkBottom
      ? h - Math.ceil((limit * h) / height)
      : h - 1 - Math.floor((limit * h) / height);
    reader ??= new FrameAlphaReader(gl);
    reader.readRow(row, () => {
      // К моменту ответа GPU окно уже могло отойти от края.
      const current = edges?.[side];
      if (current === undefined || (side === 'top' ? current < limit : current > limit)) return;
      const layer = host.layer();
      if (!layer?.seatSettled || height !== root.clientHeight || h !== gl.drawingBufferHeight)
        return;
      layer.leaveScreenEdge();
      clearEdges();
    });
  }

  function finish(event?: Event): void {
    if (!held) return;
    const { id, pointer, grab } = held;
    held = undefined;
    // Принятый захват снимает привязку в main. При отклонённом
    // нажатии (например, на рамке ресайза) поза должна сохраниться.
    const layer = host.layer();
    if (grab !== 'resize' && !layer?.seated) layer?.release();
    if (root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer);
    host.input({ type: 'finish', id, released: event?.type === 'pointerup' });
  }

  function syncClip(): void {
    if (held && !held.silent && host.explicit()) {
      if (held.grab !== 'window') return finish();
      held.silent = true;
      host.input({ type: 'silence', id: held.id });
    }
  }

  function down(event: PointerEvent): void {
    if (held || event.button !== 0 || !event.isPrimary) return;
    const { clientX: x, clientY: y, pointerId: pointer } = event;
    if (host.resizeEnabled?.() && resizeEdge(x, y, root.clientWidth, root.clientHeight)) {
      root.setPointerCapture(pointer);
      const id = ++sequence;
      held = { id, pointer, grab: 'resize', silent: true };
      host.input({ type: 'resize', id, x, y });
      return;
    }
    const hit = host.pick({ x, y });
    if (!hit) return;
    const silent = host.explicit();
    const grab = silent || !host.layer() ? 'window' : hit;
    root.setPointerCapture(pointer);
    const id = ++sequence;
    held = { id, pointer, grab, silent };
    const target = grab === 'window' ? 'carry' : grab.name;
    host.input({ type: 'down', id, target, x, y, silent });
  }

  function move(event: PointerEvent): void {
    if (!held && host.resizeEnabled) {
      const edge = host.resizeEnabled()
        ? resizeEdge(event.clientX, event.clientY, root.clientWidth, root.clientHeight)
        : null;
      const direction =
        edge && (edge.dy < 0 ? 'n' : edge.dy ? 's' : '') + (edge.dx < 0 ? 'w' : edge.dx ? 'e' : '');
      root.style.cursor = direction ? `${direction}-resize` : '';
    }
    if (!held || event.pointerId !== held.pointer) return;
    if (!(event.buttons & 1)) return finish();
    syncClip();
    if (!held) return;
    const { id, grab } = held;
    if (grab === 'window' || grab === 'resize') host.input({ type: 'move', id });
    else {
      const { clientX: x, clientY: y } = event;
      if (host.layer()?.pull(grab, { x, y })) host.input({ type: 'pull', id, x, y });
    }
  }

  function end(event: PointerEvent): void {
    if (held?.pointer === event.pointerId) finish(event);
  }

  const off = host.onInput((command) => {
    if (command.type === 'seat') {
      const layer = host.layer();
      if (command.edges) {
        if (command.id !== sequence || !layer?.seated) return;
        if (command.edges.top === undefined && command.edges.bottom === undefined) clearEdges();
        else {
          edges = command.edges;
          nextCheck = 0;
        }
      } else if (command.id === null) {
        clearEdges();
        if (layer?.seated) layer.release();
      } else if (command.id === sequence && !held && !host.explicit()) {
        clearEdges();
        layer?.sit();
      }
      return;
    }
    if (command.id !== held?.id) return;
    if (command.type === 'finish') finish();
    else if (!held.silent && held.grab === 'window') host.layer()?.move(command.dx);
  });
  const ends = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  for (const type of ends) root.addEventListener(type, end);
  window.addEventListener('blur', finish);
  window.addEventListener('pagehide', finish);
  document.addEventListener('visibilitychange', finish);
  return {
    syncClip,
    checkSeatEdges,
    dispose() {
      clearEdges();
      finish();
      off();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      for (const type of ends) root.removeEventListener(type, end);
      window.removeEventListener('blur', finish);
      window.removeEventListener('pagehide', finish);
      document.removeEventListener('visibilitychange', finish);
    },
  };
}
