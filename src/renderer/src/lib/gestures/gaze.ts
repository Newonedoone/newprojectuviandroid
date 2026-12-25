import { MathUtils, Quaternion, Vector3 } from 'three';
import { DEG, front, left, type Joint, type Rig } from './rig';

// Вариант D коррекции осанки и взгляда. Углы в радианах, доли безразмерные.
const D = {
  back: 2.4 * DEG,
  spineShare: 0.75,
  faceUp: 5 * DEG,
  faceDown: 9 * DEG,
  faceYaw: 10 * DEG,
  neckShare: 0.4,
  eyeGain: 0.8,
  eyeYaw: 7.5 * DEG,
  eyePitch: 5.5 * DEG,
};

function saturate(x: number, limit: number): number {
  return limit * Math.tanh(x / limit);
}
function yaw(v: Vector3): number {
  return Math.atan2(v.x, v.z);
}
function pitch(v: Vector3): number {
  return Math.asin(MathUtils.clamp(v.y, -1, 1));
}
function delta(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

export class Gaze {
  private neck?: Joint;
  private chest?: Joint;
  private eyes: Joint[];
  private chain: Joint[] = [];
  private face = new Vector3();
  private gaze = new Vector3();
  private lean = 0;
  private v = new Vector3();
  private tmp = new Vector3();
  private change = new Quaternion();
  private target = new Quaternion();
  private turn = new Quaternion();

  constructor(private rig: Rig) {
    this.neck = rig.get('neck');
    this.chest = rig.get('chest') ?? rig.get('upperChest');
    const l = rig.get('leftEye'),
      r = rig.get('rightEye');
    this.eyes = l && r ? [l, r] : [];
    for (let j: Joint | undefined = rig.head; j; j = j.parent) this.chain.unshift(j);
  }

  private direction(out: Vector3): Vector3 {
    out.set(0, 0, 0);
    for (const eye of this.eyes) {
      eye.update();
      out.add(this.tmp.copy(front).applyQuaternion(eye.world));
    }
    return out.normalize();
  }

  private aim(y: number, p: number): Quaternion {
    this.tmp.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
    return this.change.setFromUnitVectors(this.v, this.tmp);
  }

  private inclination(): number {
    const span = this.v.subVectors((this.neck ?? this.rig.head).position, this.rig.hips.position);
    return Math.atan2(-span.z, span.y);
  }

  capture(): void {
    this.lean = this.inclination();
    this.face.copy(front).applyQuaternion(this.rig.head.world);
    this.direction(this.gaze);
  }

  align(weight: number): void {
    const { head, spine } = this.rig;
    for (const j of this.chain) j.update();
    const back = this.inclination() - this.lean;
    if (back > 0) {
      const wanted = this.lean + saturate(back, D.back);
      const share = this.chest ? D.spineShare : 1;
      for (let pass = 0; pass < 2; pass++) {
        const error = this.inclination() - wanted;
        const span = this.v;
        const top = (this.neck ?? head).position;
        const lever = this.tmp.copy(top).addScaledVector(spine.position, -share);
        if (this.chest) lever.addScaledVector(this.chest.position, share - 1);
        const angle =
          (error * (span.y ** 2 + span.z ** 2)) /
          Math.max(1e-6, span.y * lever.y + span.z * lever.z);
        for (const j of this.chain) {
          j.update();
          if (j === spine || j === this.chest) {
            this.turn.setFromAxisAngle(left, angle * (j === spine ? share : 1 - share));
            j.setWorld(this.turn.multiply(j.world));
          }
        }
      }
    }
    // Кратчайшая дуга направления лица сохраняет наклон к плечу.
    this.v.copy(front).applyQuaternion(head.world);
    const y = yaw(this.face),
      p = pitch(this.face),
      dp = pitch(this.v) - p;
    const change = this.aim(
      y + saturate(delta(yaw(this.v), y), D.faceYaw),
      p + saturate(dp, dp >= 0 ? D.faceUp : D.faceDown),
    );
    this.target.multiplyQuaternions(change, head.world);
    if (this.neck)
      this.neck.setWorld(this.turn.identity().slerp(change, D.neckShare).multiply(this.neck.world));
    head.setWorld(this.target);
    if (!this.eyes.length) return;
    this.direction(this.v);
    const ey = yaw(this.v),
      ep = pitch(this.v);
    const fix = this.aim(
      ey + weight * saturate(delta(yaw(this.gaze), ey) * D.eyeGain, D.eyeYaw),
      ep + weight * saturate((pitch(this.gaze) - ep) * D.eyeGain, D.eyePitch),
    );
    for (const eye of this.eyes) eye.setWorld(this.turn.multiplyQuaternions(fix, eye.world));
  }
}
