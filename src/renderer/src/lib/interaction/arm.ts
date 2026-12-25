import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { smooth } from '../gestures/retarget';
import { DEG, front, type Humanoid, type Joint, type Rig } from '../gestures/rig';
import type { Torso } from '../gestures/torso';

type Side = 'left' | 'right';

// Ортонормированный базис плеча. Вторая ось — нормаль к плоскости сгиба.
function basis(x: Vector3, y: Vector3, out: Quaternion): Quaternion {
  return out.setFromRotationMatrix(frame.makeBasis(x, y, z.crossVectors(x, y)));
}

const frame = new Matrix4();
const z = new Vector3();

export class ArmIK {
  readonly sign: number;
  readonly length: number;
  readonly shoulder?: Joint;
  readonly fingers: Joint[] = [];
  private toRest: Matrix4;
  private axis: Vector3;
  private hinge: Vector3;
  private rest = new Quaternion();
  private straight = new Quaternion();
  private turn = new Quaternion();
  private a: number;
  private b = 0;
  private min = 0;
  private max = 0;
  private mid = new Vector3();
  private along = new Vector3();
  private bend = new Vector3();
  private elbow = new Vector3();
  private goal = new Vector3();
  private local = new Vector3();
  private v = new Vector3();
  private head = new Vector3();
  private wrist = new Quaternion();

  static create(rig: Rig, human: Humanoid, side: Side): ArmIK | undefined {
    const upper = rig.get(`${side}UpperArm`);
    const lower = rig.get(`${side}LowerArm`);
    const hand = rig.get(`${side}Hand`);
    const raw = human.rawHumanBones[`${side}Hand`]?.node;
    if (!raw || !upper || !lower || !hand || lower.parent !== upper || hand.parent !== lower)
      return;
    if (Math.min(lower.offset.length(), hand.offset.length()) < 1e-4) return;
    return new ArmIK(rig, side, upper, lower, hand, raw.matrixWorld);
  }

  private constructor(
    private rig: Rig,
    side: Side,
    readonly upper: Joint,
    readonly lower: Joint,
    readonly hand: Joint,
    rawWorld: Matrix4,
  ) {
    this.sign = side === 'left' ? 1 : -1;
    this.shoulder = rig.get(`${side}Shoulder`);
    for (const finger of ['Index', 'Middle', 'Ring', 'Little'] as const) {
      for (const segment of ['Proximal', 'Intermediate'] as const) {
        const joint = rig.get(`${side}${finger}${segment}`);
        if (joint) this.fingers.push(joint);
      }
    }
    this.toRest = rig.worldToRig().multiply(rawWorld);
    this.toRest.setPosition(0, 0, 0);
    this.a = lower.offset.length();
    this.length = this.a + hand.offset.length();
    this.axis = lower.offset.clone().normalize();
    this.hinge = new Vector3().crossVectors(this.axis, front);
    if (this.hinge.lengthSq() < 1e-6) this.hinge.set(0, -this.sign, 0);
    basis(this.axis, this.hinge.normalize(), this.rest).invert();
  }

  // Последнее звено заканчивается в точке на поверхности ладони.
  // Перевод из raw в нормализованный риг — через матрицу в момент загрузки.
  grab(local: Vector3): void {
    const { hand, axis, hinge, v, a } = this;
    this.wrist.setFromAxisAngle(front, -this.sign * 0.1);
    v.copy(local).applyMatrix4(this.toRest).applyQuaternion(this.wrist).add(hand.offset);
    const b = (this.b = Math.max(v.length(), 0.1 * this.length));
    this.straight.setFromUnitVectors(v.normalize(), axis);

    // Угол между плечом и лучом локоть — контакт отличается от сгиба
    // самого локтя. Проецируем предплечье на плоскость сгиба, чтобы держать
    // 8–122° и при захвате за край ладони или широкую манжету.
    v.copy(hand.offset).normalize().applyQuaternion(this.straight);
    const x = axis.dot(v);
    const y = axis.dot(this.local.crossVectors(hinge, v));
    const radius = Math.max(1e-6, Math.hypot(x, y));
    const reach = (bend: number): number => {
      const angle = Math.atan2(y, x) + Math.acos(MathUtils.clamp(Math.cos(bend) / radius, -1, 1));
      const cos = Math.cos(MathUtils.clamp(angle, 4 * DEG, 150 * DEG));
      return Math.sqrt(a * a + b * b + 2 * a * b * cos);
    };
    this.min = reach(122 * DEG);
    this.max = reach(8 * DEG);
  }

  private clearance(p: Vector3, radius: number, torso?: Torso): number {
    const { v, rig, length } = this;
    let push = 0;
    if (torso) {
      const local = torso.local(p, this.local);
      push = torso.size * torso.push(local, radius / torso.size, front);
    } else {
      // У ригов без груди или с разрывом сетки оставляем защиту корпуса.
      v.subVectors(p, rig.hips.position);
      if (v.y > -0.5 * length && v.y < this.upper.position.y - rig.hips.position.y) {
        const r = 0.28 * length + radius;
        if (Math.abs(v.x) < r) push = Math.max(0, Math.sqrt(r * r - v.x * v.x) - v.z);
      }
    }
    // Голова и шея не входят в сечения Torso. Защищаем их отдельно.
    v.subVectors(p, this.head);
    const y = Math.max(0, Math.abs(v.y) - 0.1 * length);
    const section = (0.28 * length + radius) ** 2 - v.x * v.x - y * y;
    if (section > 0) push = Math.max(push, Math.sqrt(section) - v.z);
    return push;
  }

  private fit(target: Vector3, ray: Vector3, torso?: Torso): number {
    const { upper, sign, length, goal, v, min, max } = this;
    this.head
      .set(0, 0.12 * length, 0.03 * length)
      .applyQuaternion(this.rig.head.world)
      .add(this.rig.head.position);

    // Сначала меняем глубину вдоль луча через курсор. Над плечом и
    // поперёк тела рука выходит вперёд, локоть не складывается до упора.
    goal.subVectors(target, upper.position);
    const depth = goal.dot(ray);
    const across = v.copy(goal).addScaledVector(ray, -depth).length();
    const near = Math.sqrt(Math.max(0, min * min - across * across));
    const wanted = Math.max(depth, near, 0.46 * length * smooth(1 - across / max));
    const budget = Math.sqrt(Math.max(0, max * max - across * across));
    goal.copy(v).clampLength(0, max).addScaledVector(ray, Math.min(wanted, budget));
    const cross = Math.abs(upper.position.x - this.rig.hips.position.x) + 0.53 * length;
    goal.x = sign * Math.max(-cross, sign * goal.x);
    goal.z = Math.max(-0.2 * length, goal.z);
    goal.add(upper.position);
    for (let i = 0; i < 3; i++) {
      const push = this.clearance(goal, 0.11 * length, torso);
      if (push < 1e-4) break;
      if (ray.z > 0.5) goal.addScaledVector(ray, push / ray.z);
      else goal.z += push;
    }
    goal.sub(upper.position);
    // Сохраняем запас спереди при ограничении длины руки.
    const extra = Math.min(0.65 * max, Math.max(goal.z, 0));
    if (goal.length() > max && extra > 0) {
      goal.z = 0;
      goal.clampLength(0, Math.sqrt(max * max - extra * extra));
      goal.z = extra;
    }
    if (goal.lengthSq() < 1e-10) goal.copy(front).multiplyScalar(min);
    return MathUtils.clamp(goal.length(), min, max);
  }

  solve(target: Vector3, ray: Vector3, torso?: Torso): void {
    const { upper, lower, hand, a, b, sign, length, goal, turn, v, along, bend, elbow } = this;
    const distance = this.fit(target, ray, torso);
    along.copy(goal).normalize();
    goal.copy(upper.position).addScaledVector(along, distance);

    // Перенос полюса из положения «рука перед собой» кратчайшей дугой.
    // Сингулярность остаётся позади спины, вне области досягаемости.
    turn.setFromUnitVectors(front, along);
    bend
      .set(sign * 0.8, -1, 0)
      .normalize()
      .applyQuaternion(turn);
    const u = (a * a - b * b + distance * distance) / (2 * distance);
    const h = Math.sqrt(Math.max(0, a * a - u * u));
    for (let i = 0; i < 3; i++) {
      elbow.copy(upper.position).addScaledVector(along, u).addScaledVector(bend, h);
      if (i === 2) break;
      const push = this.clearance(elbow, 0.06 * length, torso);
      const mid = this.mid.copy(elbow).lerp(goal, 0.5);
      const correction = Math.max(push, this.clearance(mid, 0.055 * length, torso));
      if (correction < 1e-4) break;
      v.set(sign * 0.5, 0, 1);
      v.addScaledVector(along, -v.dot(along));
      bend.addScaledVector(v, Math.min(1, correction / h)).normalize();
    }
    const normal = this.local.crossVectors(bend, along).normalize();
    basis(v.subVectors(elbow, upper.position).normalize(), normal, turn);
    upper.setWorld(turn.multiply(this.rest));
    const angle = Math.acos(MathUtils.clamp((distance ** 2 - a * a - b * b) / (2 * a * b), -1, 1));
    lower.local.setFromAxisAngle(this.hinge, angle).multiply(this.straight);
    lower.update();
    hand.local.copy(this.wrist);
    hand.update();
  }
}
