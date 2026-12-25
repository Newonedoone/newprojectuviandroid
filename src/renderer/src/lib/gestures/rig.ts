import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import { Matrix4, type Object3D, Quaternion, Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const up = new Vector3(0, 1, 0);
export const front = new Vector3(0, 0, 1);
export const left = new Vector3(1, 0, 0);

// Оси аватара в rest: +X влево, +Y вверх, +Z вперёд. Внешний поворот
// пользователя не участвует. Как VRMHumanoid.update, учитываем перенос
// только у hips. Масштаб груди от дыхания на длины костей не влияет.
export class Joint {
  readonly local = new Quaternion();
  readonly base = new Quaternion();
  readonly world = new Quaternion();
  readonly position = new Vector3();
  readonly offset: Vector3;

  constructor(
    readonly node: Object3D,
    readonly parent: Joint | undefined,
    private sign: number,
  ) {
    const { x, y, z } = node.position;
    this.offset = new Vector3(sign * x, y, sign * z);
    this.update();
  }

  read(): void {
    const { x, y, z, w } = this.node.quaternion;
    this.local.set(this.sign * x, y, this.sign * z, w);
    this.update();
  }

  write(q: Quaternion): void {
    this.node.quaternion.set(this.sign * q.x, q.y, this.sign * q.z, q.w);
  }

  update(): void {
    this.position.copy(this.offset);
    if (this.parent) {
      this.position.applyQuaternion(this.parent.world).add(this.parent.position);
      this.world.multiplyQuaternions(this.parent.world, this.local);
    } else this.world.copy(this.local);
  }

  setWorld(q: Quaternion): void {
    if (this.parent) this.local.copy(this.parent.world).invert().multiply(q);
    else this.local.copy(q);
    this.update();
  }
}

export type Humanoid = Pick<
  VRM['humanoid'],
  'normalizedHumanBonesRoot' | 'getNormalizedBoneNode'
> & {
  readonly rawHumanBones: Partial<VRM['humanoid']['rawHumanBones']>;
};

export class Rig {
  private nodes = new Map<Object3D, Joint>();
  private sign: number;
  readonly hips: Joint;
  readonly spine: Joint;
  readonly head: Joint;
  readonly joints: Joint[] = [];
  private basePosition = new Vector3();

  constructor(private human: Humanoid) {
    // Нормализованные кости уже используют имена пальцев VRM 1.0 в обеих версиях.
    const l = human.getNormalizedBoneNode('leftUpperArm');
    const r = human.getNormalizedBoneNode('rightUpperArm');
    const width =
      l && r ? l.getWorldPosition(new Vector3()).sub(r.getWorldPosition(new Vector3())) : null;
    if (!width || width.lengthSq() < 1e-8) throw Error('Missing arm span');
    const basis = human.normalizedHumanBonesRoot.getWorldQuaternion(new Quaternion());
    this.sign = Math.sign(width.applyQuaternion(basis.invert()).x);
    if (!this.sign) throw Error('Invalid rest pose');
    const hips = this.get('hips'),
      spine = this.get('spine'),
      head = this.get('head');
    if (!hips || !spine || !head || head.position.y <= hips.position.y)
      throw Error('Missing torso');
    this.hips = hips;
    this.spine = spine;
    this.head = head;
  }

  get(name: VRMHumanBoneName): Joint | undefined {
    const node = this.human.getNormalizedBoneNode(name);
    if (node) return this.bind(node);
    return undefined;
  }

  // Перевод вершин из мировой системы в те же оси, что у Joint.position.
  worldToRig(): Matrix4 {
    return this.rigToWorld(new Matrix4()).invert();
  }

  rigToWorld(out: Matrix4): Matrix4 {
    const root = this.human.normalizedHumanBonesRoot;
    root.updateWorldMatrix(true, false);
    return out.makeScale(this.sign, 1, this.sign).premultiply(root.matrixWorld);
  }

  private bind(node: Object3D): Joint {
    let joint = this.nodes.get(node);
    if (!joint) {
      const parent = node.parent;
      if (!parent) throw Error('Detached skeleton');
      joint = new Joint(
        node,
        parent === this.human.normalizedHumanBonesRoot ? undefined : this.bind(parent),
        this.sign,
      );
      this.nodes.set(node, joint);
      this.joints.push(joint);
    }
    return joint;
  }

  // При перехвате нужна именно показанная поза, включая предыдущую
  // поправку. Снимок для restore() при этом должен остаться нетронутым.
  readPose(): void {
    const p = this.hips.node.position;
    this.hips.offset.set(this.sign * p.x, p.y, this.sign * p.z);
    for (const joint of this.joints) joint.read();
  }

  save(): void {
    const p = this.basePosition.copy(this.hips.node.position);
    this.hips.offset.set(this.sign * p.x, p.y, this.sign * p.z);
    for (const joint of this.joints) {
      joint.read();
      joint.base.copy(joint.local);
    }
  }

  write(): void {
    const p = this.hips.offset;
    this.hips.node.position.set(this.sign * p.x, p.y, this.sign * p.z);
    for (const joint of this.joints) joint.write(joint.local);
  }

  restore(): void {
    this.hips.node.position.copy(this.basePosition);
    for (const joint of this.joints) joint.write(joint.base);
  }
}
