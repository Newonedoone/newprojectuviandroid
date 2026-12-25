import { type Camera, Euler, MathUtils, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { smooth } from '../gestures/retarget';
import { front, type Humanoid, type Rig } from '../gestures/rig';
import { Torso } from '../gestures/torso';
import { ArmIK } from './arm';
import { GrabGaze } from './gaze';
import type { LimbAnchor, ScreenPoint } from './target';

export class HandPull {
  private left?: ArmIK;
  private right?: ArmIK;
  private arm?: ArmIK;
  readonly torso?: Torso;
  private gaze: GrabGaze;
  private world = new Matrix4();
  private target = new Vector3();
  private goal = new Vector3();
  private ray = new Vector3();
  private v = new Vector3();
  private angles = new Euler(0, 0, 0, 'YXZ');
  private turn = new Quaternion();
  private first = true;
  anchor?: LimbAnchor;

  constructor(
    private rig: Rig,
    human: Humanoid,
    model: Object3D,
  ) {
    this.left = ArmIK.create(rig, human, 'left');
    this.right = ArmIK.create(rig, human, 'right');
    this.gaze = new GrabGaze(rig);
    try {
      this.torso = Torso.create(rig, human, model);
    } catch {
      console.warn('[Companion] Could not measure torso, using joint bounds');
    }
  }

  start(anchor: LimbAnchor, point: ScreenPoint): boolean {
    const arm =
      anchor.name === 'leftHand' ? this.left : anchor.name === 'rightHand' ? this.right : undefined;
    if (!arm) return false;
    this.arm = arm;
    this.anchor = anchor;
    arm.grab(anchor.local);
    this.first = true;
    this.gaze.reset();
    this.move(point);
    return true;
  }

  move(point: ScreenPoint): void {
    this.anchor?.goal(point, this.target);
  }

  reset(): void {
    this.anchor = undefined;
    this.arm = undefined;
  }

  apply(dt: number, camera: Camera): void {
    const { arm, rig, goal, v, angles, turn } = this;
    if (!arm) return;
    const { sign, length, upper, shoulder } = arm;
    rig.rigToWorld(this.world).invert();
    v.copy(this.target).applyMatrix4(this.world);
    if (this.first) goal.copy(v);
    else goal.lerp(v, 1 - Math.exp(-32 * dt));
    this.first = false;
    this.ray
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.world)
      .sub(goal)
      .normalize();
    if (this.ray.z < 0) this.ray.negate();

    // Отклик на вытягивание относительно плеча. Вклад свободной руки
    // добавляем к текущему жесту D. Ноги и таз не трогаем.
    v.subVectors(goal, upper.position).divideScalar(length);
    const lift = smooth((v.y + 0.38) / 1.15);
    const pull = MathUtils.clamp(v.x, -1, 1);
    const across = smooth((-sign * pull) / 0.7);
    rig.spine.local.multiply(
      turn.setFromEuler(angles.set(-0.06 * lift, pull * 0.19, -pull * 0.11)),
    );
    if (shoulder) {
      shoulder.local.setFromEuler(angles.set(0, -sign * across * 0.32, sign * lift * 0.38));
    }
    const free = arm === this.left ? this.right : this.left;
    if (free) {
      const spread = 0.04 + 0.1 * lift + 0.1 * Math.abs(pull);
      free.upper.local.premultiply(turn.setFromAxisAngle(front, -sign * spread));
    }
    turn.setFromAxisAngle(front, -sign * (0.08 + 0.1 * lift));
    for (const finger of arm.fingers) finger.local.multiply(turn);
    for (const joint of rig.joints) joint.update();
    this.torso?.update();
    arm.solve(goal, this.ray, this.torso);
    this.gaze.lookAt(arm.hand.position, arm.length, dt);
  }
}
