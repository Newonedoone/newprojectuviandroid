import { type Object3D, Quaternion, Vector3 } from 'three';
import { smooth } from './retarget';
import type { Humanoid, Joint, Rig } from './rig';
import { Torso } from './torso';

type Side = 'left' | 'right';

// Радиусы контрольных точек и предельный отвод в долях длины руки.
// Запас учитывает толщину пальцев и задержку фильтра на подходе к телу.
const radii = { wrist: 0.062, knuckle: 0.047, distal: 0.039, tip: 0.035 };
const maxReach = 0.3;
const approachHalfLife = 0.02;
const releaseHalfLife = 0.046;

class Arm {
  private probes: { joint: Joint; radius: number; tip?: Vector3 }[] = [];
  private palm?: Joint;
  private offset = new Vector3();
  private v = new Vector3();
  private local = new Vector3();
  private direction = new Vector3();
  private target = new Vector3();
  private elbow = new Vector3();
  private turn = new Quaternion();
  private wrist = new Quaternion();
  private length: number;

  constructor(
    rig: Rig,
    side: Side,
    private upper: Joint,
    private lower: Joint,
    private hand: Joint,
    private torso: Torso,
  ) {
    this.length = lower.offset.length() + hand.offset.length();
    const scale = this.length / torso.size;
    this.probes.push({ joint: hand, radius: radii.wrist * scale });
    this.palm = rig.get(`${side}MiddleProximal`);
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const) {
      const base = rig.get(`${side}${finger}Proximal`);
      const end = rig.get(`${side}${finger}Distal`);
      if (base) this.probes.push({ joint: base, radius: radii.knuckle * scale });
      if (end) {
        this.probes.push({ joint: end, radius: radii.distal * scale });
        // У VRM нет обязательной кости кончика пальца.
        const tip = end.offset.clone().clampLength(0, 0.045 * this.length);
        this.probes.push({ joint: end, radius: radii.tip * scale, tip });
      }
    }
  }

  reset(): void {
    this.offset.setScalar(0);
  }

  apply(dt: number, weight: number): void {
    const { upper, lower, hand, torso, direction, local, target, v, offset } = this;
    // Одна нормаль для всей кисти. У пояса отводим к ближайшему боку,
    // в жесте поперёк корпуса — вперёд. Фаланги не разворачиваем.
    v.copy(hand.position);
    if (this.palm) v.lerp(this.palm.position, 0.65);
    torso.local(v, local);
    direction.set(local.x, 0, local.z * 1.4 + 0.09);
    if (direction.lengthSq() < 1e-6) direction.set(0, 0, 1);
    direction.normalize();
    let push = 0;
    for (const { joint, radius, tip } of this.probes) {
      if (tip) v.copy(tip).applyQuaternion(joint.world).add(joint.position);
      else v.copy(joint.position);
      push = Math.max(push, torso.push(torso.local(v, target), radius, direction));
    }
    const distance = Math.min(push * torso.size * 1.1, this.length * maxReach);
    if (!distance && !offset.lengthSq()) return;
    torso.worldDirection(direction, local.y, target).multiplyScalar(distance);
    // Сглаживаем только добавку. Отпускаем медленнее подхода, чтобы рука
    // не отскакивала при каждом изменении ближайшего пальца.
    const halfLife = distance > offset.length() ? approachHalfLife : releaseHalfLife;
    const step = target.sub(offset).multiplyScalar(1 - Math.pow(0.5, dt / halfLife));
    offset.add(step.clampLength(0, this.length * 2.5 * dt));
    if (offset.lengthSq() < 1e-8 * this.length ** 2) {
      this.reset();
      return;
    }

    // Две дуги вместо сдвига суставов. Сначала отводим локоть, затем
    // направляем предплечье к цели, сохраняя исходную ориентацию кисти.
    this.wrist.copy(hand.world);
    const gain = smooth(weight / 0.55);
    target.copy(hand.position).addScaledVector(offset, gain);
    this.elbow.copy(lower.position).addScaledVector(offset, 0.83 * gain);
    this.aim(upper, lower, this.elbow);
    hand.update();
    this.aim(lower, hand, target);
    hand.setWorld(this.wrist);
  }

  private aim(parent: Joint, child: Joint, target: Vector3): void {
    const from = this.v.subVectors(child.position, parent.position).normalize();
    const to = target.sub(parent.position).normalize();
    parent.setWorld(this.turn.setFromUnitVectors(from, to).multiply(parent.world));
    child.update();
  }
}

export class HandClearance {
  private arms: Arm[] = [];

  static create(rig: Rig, human: Humanoid, model: Object3D): HandClearance | undefined {
    try {
      const torso = Torso.create(rig, human, model);
      if (torso) return new HandClearance(rig, torso);
    } catch {
      console.warn('[OpenANI] Could not measure torso, keeping original gestures');
    }
    return;
  }

  private constructor(
    private rig: Rig,
    private torso: Torso,
  ) {
    for (const side of ['left', 'right'] as const) {
      const upper = rig.get(`${side}UpperArm`);
      const lower = rig.get(`${side}LowerArm`);
      const hand = rig.get(`${side}Hand`);
      if (!upper || !lower || !hand || lower.parent !== upper || hand.parent !== lower) continue;
      const a = lower.offset.length();
      const b = hand.offset.length();
      // У вырожденной цепи отвод мог бы перевернуть локоть.
      if (!(Math.min(a, b) > maxReach * (a + b))) continue;
      this.arms.push(new Arm(rig, side, upper, lower, hand, torso));
    }
  }

  reset(): void {
    for (const arm of this.arms) arm.reset();
  }

  apply(dt: number, weight: number): void {
    for (const joint of this.rig.joints) joint.update();
    this.torso.update();
    for (const arm of this.arms) arm.apply(dt, weight);
  }
}
