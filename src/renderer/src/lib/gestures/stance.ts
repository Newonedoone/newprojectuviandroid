import { Quaternion, Vector3 } from 'three';
import type { PoseSample } from './poses';
import { DEG, front, up, type Joint, type Rig } from './rig';

// Разговорная стойка B. Метры, градусы и секунды.
const limits = new Vector3(0.025, 0.018, 0.03);
const kneeAngle = 8 * DEG;
const halfLife = 0.15;

export class Leg {
  readonly anchor: Vector3;
  readonly toe?: number;
  private forward: Vector3;
  readonly a: number;
  readonly b: number;
  private reachSq: number;
  private axis = new Vector3();
  private tangent = new Vector3();
  private direction = new Vector3();
  private turn = new Quaternion();

  constructor(
    readonly thigh: Joint,
    readonly shin: Joint,
    readonly foot: Joint,
    readonly sign: number,
    toes?: Joint,
  ) {
    this.anchor = foot.position.clone();
    if (toes) this.toe = toes.position.z - this.anchor.z;
    this.forward = toes ? toes.position.clone().sub(this.anchor).setY(0) : front.clone();
    if (this.forward.lengthSq() < 1e-8) this.forward.copy(front);
    this.forward.normalize();
    this.a = shin.offset.length();
    this.b = foot.offset.length();
    this.reachSq = this.a ** 2 + this.b ** 2 + 2 * this.a * this.b * Math.cos(kneeAngle);
  }

  get size(): number {
    return this.a + this.b;
  }

  drop(): number {
    this.thigh.update();
    const d = this.axis.subVectors(this.thigh.position, this.anchor);
    return d.y - Math.sqrt(Math.max(0, this.reachSq - d.x * d.x - d.z * d.z));
  }

  fit(): void {
    const { thigh, shin, foot, axis, tangent, a, b, direction, turn } = this;
    thigh.update();
    shin.update();
    axis.subVectors(this.anchor, thigh.position);
    const reach = Math.max(Math.abs(a - b) + 1e-5, Math.min(a + b - 1e-5, axis.length()));
    axis.normalize();
    tangent.copy(this.forward).addScaledVector(axis, -this.forward.dot(axis)).normalize();
    const along = (a * a - b * b + reach * reach) / (2 * reach);
    const knee = axis
      .multiplyScalar(along)
      .addScaledVector(tangent, Math.sqrt(Math.max(0, a * a - along * along)));
    direction.subVectors(shin.position, thigh.position).normalize();
    thigh.setWorld(turn.setFromUnitVectors(direction, knee.normalize()).multiply(thigh.world));
    shin.update();
    foot.update();
    direction.subVectors(foot.position, shin.position).normalize();
    shin.setWorld(
      turn
        .setFromUnitVectors(direction, axis.subVectors(this.anchor, shin.position).normalize())
        .multiply(shin.world),
    );
    foot.setWorld(turn.identity());
  }
}

function leg(rig: Rig, side: 'left' | 'right'): Leg | undefined {
  const thigh = rig.get(`${side}UpperLeg`),
    shin = rig.get(`${side}LowerLeg`),
    foot = rig.get(`${side}Foot`);
  if (!thigh || !shin || !foot || shin.offset.length() < 1e-4 || foot.offset.length() < 1e-4)
    return;
  return new Leg(thigh, shin, foot, side === 'left' ? 1 : -1, rig.get(`${side}Toes`));
}

export class Stance {
  readonly legs: readonly Leg[];
  private tilt = new Quaternion();
  private shift = new Vector3();
  private offset = new Vector3();
  private source = new Quaternion();
  private torso = new Quaternion();
  private turn = new Quaternion();
  private started = false;

  constructor(private rig: Rig) {
    const l = leg(rig, 'left'),
      r = leg(rig, 'right');
    this.legs = l && r ? [l, r] : [];
  }

  reset(): void {
    this.started = false;
  }

  apply({ a, b, fraction }: PoseSample, dt: number): void {
    if (!this.legs.length) return;
    const { hips, spine } = this.rig;
    const size = this.legs[0].size;
    const motion = this.offset.lerpVectors(a.offset, b.offset, fraction);
    motion.set(
      limits.x * Math.tanh((size * motion.x) / (limits.x * 3)),
      limits.y * Math.tanh((size * motion.y) / (limits.y * 3)),
      limits.z * Math.tanh((size * motion.z) / (limits.z * 3)),
    );
    const alpha = this.started ? 1 - Math.pow(0.5, dt / halfLife) : 1;
    this.started = true;
    this.shift.lerp(motion, alpha);
    const source = this.source.slerpQuaternions(a.hips, b.hips, fraction);
    const direction = this.offset.copy(front).applyQuaternion(source);
    const yaw = Math.atan2(direction.x, direction.z);
    const quiet = 8 * DEG * Math.tanh(yaw / (18 * DEG));
    source.premultiply(this.turn.setFromAxisAngle(up, quiet - yaw));
    this.tilt.slerp(source, alpha);
    this.torso
      .multiplyQuaternions(hips.local, spine.local)
      .premultiply(this.turn.setFromAxisAngle(up, quiet));
    hips.local.slerp(this.tilt, 0.3);
    spine.local.copy(hips.local).invert().multiply(this.torso);
    hips.offset.add(this.shift);
    hips.update();
    hips.offset.y -= Math.max(0, this.legs[0].drop(), this.legs[1].drop());
    hips.update();
    for (const leg of this.legs) leg.fit();
  }
}
