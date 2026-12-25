import { type Object3D, type PerspectiveCamera, Vector3 } from 'three';
import { LIMBS, PULL_THRESHOLD } from '../../../../preload/avatar-interaction';
import type { Humanoid } from '../gestures/rig';

export { LIMBS };
export type Limb = (typeof LIMBS)[number];
export interface ScreenPoint {
  x: number;
  y: number;
}

// Дополнительные кости перчаток, обуви и фаланг наследуют принадлежность
// запястья или стопы. У некоторых VRM манжета и остриё сидят на отдельной
// ветке, начинающейся в том же суставе. Сравниваем в общей системе родителя.
export function limbOf(node: Object3D | null, human: Humanoid): Limb | undefined {
  while (node) {
    for (const name of LIMBS) {
      const joint = human.rawHumanBones[name]?.node;
      if (!joint) continue;
      if (node === joint) return name;
      if (
        node.parent &&
        node.parent === joint.parent &&
        node.position.distanceToSquared(joint.position) < 1e-6 * joint.position.lengthSq()
      )
        return name;
    }
    node = node.parent;
  }
  return undefined;
}

// Для руки нужны три звена одной цепочки, для стопы ещё и опорная нога.
function chain(human: Humanoid, name: Limb): boolean {
  const side = name.startsWith('left') ? 'left' : 'right';
  const part = name.endsWith('Hand') ? 'Arm' : 'Leg';
  const upper = human.getNormalizedBoneNode(`${side}Upper${part}`);
  const lower = human.getNormalizedBoneNode(`${side}Lower${part}`);
  const tip = human.getNormalizedBoneNode(name);
  return !!(
    human.rawHumanBones[name] &&
    human.rawHumanBones[`${side}Lower${part}`] &&
    upper &&
    lower &&
    tip &&
    lower.parent === upper &&
    tip.parent === lower &&
    lower.position.lengthSq() > 1e-8 &&
    tip.position.lengthSq() > 1e-8
  );
}

export function usableLimb(human: Humanoid, name: Limb): boolean {
  if (!chain(human, name)) return false;
  if (name === 'leftFoot') return chain(human, 'rightFoot');
  if (name === 'rightFoot') return chain(human, 'leftFoot');
  return true;
}

// Сначала дешёвая проверка в проекции. Радиус зависит от длины предплечья
// или голени в мире и глубины сустава, даже если рука направлена на камеру.
// Точное попадание определяет поверхность, а не этот запас вокруг оси.
export class LimbZone {
  private a = new Vector3();
  private b = new Vector3();
  private radius = 0;
  private lower: Object3D;
  private joint: Object3D;
  private tip: Object3D;

  constructor(
    readonly name: Limb,
    human: Humanoid,
  ) {
    const side = name.startsWith('left') ? 'left' : 'right';
    const hand = name.endsWith('Hand');
    const bones = human.rawHumanBones;
    this.joint = bones[name]!.node;
    this.lower = bones[hand ? `${side}LowerArm` : `${side}LowerLeg`]!.node;
    this.tip = bones[hand ? `${side}MiddleProximal` : `${side}Toes`]?.node ?? this.joint;
  }

  update(camera: PerspectiveCamera, width: number, height: number): void {
    const { a, b } = this;
    a.setFromMatrixPosition(this.joint.matrixWorld);
    const length = b.setFromMatrixPosition(this.lower.matrixWorld).distanceTo(a);
    const depth = -b.copy(a).applyMatrix4(camera.matrixWorldInverse).z;
    if (depth <= camera.near || depth >= camera.far || !length) {
      this.radius = 0;
      return;
    }
    b.setFromMatrixPosition(this.tip.matrixWorld);
    const scale = (0.5 * height * camera.projectionMatrix.elements[5]) / depth;
    const fraction = this.tip === this.joint ? 0.8 : 0.46;
    this.radius = Math.max(3, length * fraction * scale);
    a.project(camera);
    b.project(camera);
    a.set((a.x + 1) * width * 0.5, (1 - a.y) * height * 0.5, 0);
    b.set((b.x + 1) * width * 0.5, (1 - b.y) * height * 0.5, 0);
  }

  contains(point: ScreenPoint): boolean {
    if (!this.radius) return false;
    const { a, b } = this;
    const x = point.x - a.x;
    const y = point.y - a.y;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    return (x - t * dx) ** 2 + (y - t * dy) ** 2 <= this.radius ** 2;
  }
}

// В перспективной камере постоянная глубина NDC задаёт плоскость через
// контакт, параллельную экрану. Сохраняем исходную поправку на центр пикселя
// и точку относительно кости. Движение рига больше не меняет цель мыши.
export class LimbAnchor {
  readonly local: Vector3;
  private camera: PerspectiveCamera;
  private start: Vector3;
  private x: number;
  private y: number;

  constructor(
    readonly name: Limb,
    joint: Object3D,
    camera: PerspectiveCamera,
    private width: number,
    private height: number,
    press: ScreenPoint,
    world: Vector3,
  ) {
    this.local = joint.worldToLocal(world.clone());
    this.camera = camera.clone();
    this.start = world.clone().project(this.camera);
    this.x = press.x;
    this.y = press.y;
  }

  dragged(point: ScreenPoint): boolean {
    return Math.hypot(point.x - this.x, point.y - this.y) >= PULL_THRESHOLD;
  }

  goal(point: ScreenPoint, out: Vector3): Vector3 {
    return out
      .set(
        this.start.x + (2 * (point.x - this.x)) / this.width,
        this.start.y - (2 * (point.y - this.y)) / this.height,
        this.start.z,
      )
      .unproject(this.camera);
  }
}
