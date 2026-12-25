import { type Object3D, PerspectiveCamera, type WebGLRenderer } from 'three';
import { framePixel } from '../frame-alpha';
import type { Humanoid } from '../gestures/rig';
import { VisibleSurface } from './surface';
import { LimbAnchor, LIMBS, LimbZone, type ScreenPoint, usableLimb } from './target';

export type Grab = 'window' | LimbAnchor;

/** Последний показанный кадр. До следующей отрисовки кости ещё в этой позе. */
export class AvatarPicker {
  private camera = new PerspectiveCamera();
  private width = 0;
  private height = 0;
  private bufferWidth = 0;
  private bufferHeight = 0;
  private frame = 0;
  private renderer?: WebGLRenderer;
  private model?: Object3D;
  private human?: Humanoid;
  private surface?: VisibleSurface;
  private zones: LimbZone[] = [];

  show(
    renderer: WebGLRenderer,
    model: Object3D,
    camera: PerspectiveCamera,
    human: Humanoid,
    width: number,
    height: number,
  ): number {
    if (model !== this.model || renderer !== this.renderer || human !== this.human) {
      this.dispose();
      this.renderer = renderer;
      this.model = model;
      this.human = human;
      this.zones = LIMBS.filter((name) => usableLimb(human, name)).map(
        (name) => new LimbZone(name, human),
      );
      try {
        this.surface = new VisibleSurface(model, human);
        this.surface.prepare(renderer, camera);
      } catch {
        this.disableSurface();
      }
    }
    this.width = width;
    this.height = height;
    const gl = renderer.getContext();
    this.bufferWidth = gl.drawingBufferWidth;
    this.bufferHeight = gl.drawingBufferHeight;
    this.camera.copy(camera, false);
    for (const zone of this.zones) zone.update(this.camera, width, height);
    return ++this.frame;
  }

  pick(
    point: ScreenPoint,
    width: number,
    height: number,
    alphaFrame: number,
    alpha: number | undefined,
    insideRegion = false,
  ): Grab | null {
    const { renderer, human, camera } = this;
    if (!renderer || !human) return null;
    if (width !== this.width || height !== this.height) return null;
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (gl.isContextLost() || w !== this.bufferWidth || h !== this.bufferHeight) return null;
    const pixel = framePixel({ ...point, width, height }, w, h);
    if (!pixel) return null;
    const confirmed = alphaFrame === this.frame && alpha !== undefined;
    if (confirmed && alpha <= 16) return null;
    // Если проход 1×1 недоступен, при активном ShapeInput попадание уже проверил
    // X-сервер. Нажатия на рамку ресайза дополнительно отсекает main.
    if (!this.surface) return confirmed || insideRegion ? 'window' : null;
    if (confirmed && !this.zones.some((zone) => zone.contains(point))) return 'window';

    // Указатель мог не измениться при смене позы. Старое чтение не соединяем
    // с новыми суставами. В проходе 1×1 снова проверяются и фон, и глубина.
    let hit;
    try {
      hit = this.surface.at(renderer, camera, pixel);
    } catch {
      this.disableSurface();
      return confirmed || insideRegion ? 'window' : null;
    }
    if (!hit) return confirmed ? 'window' : null;
    const zone = this.zones.find((z) => z.name === hit.name && z.contains(point));
    if (!zone) return 'window';
    const joint = human.rawHumanBones[zone.name]!.node;
    return new LimbAnchor(zone.name, joint, camera, width, height, point, hit.world);
  }

  private disableSurface(): void {
    console.warn('[Companion] Surface picking failed, keeping silhouette drag');
    this.surface?.dispose();
    this.surface = undefined;
    this.zones = [];
  }

  dispose(): void {
    this.surface?.dispose();
    this.surface = undefined;
    this.zones = [];
    this.renderer = undefined;
    this.human = undefined;
    this.model = undefined;
  }
}
