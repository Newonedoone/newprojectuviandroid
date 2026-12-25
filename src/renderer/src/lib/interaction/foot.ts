import {
  type Box3,
  type Camera,
  Euler,
  MathUtils,
  Matrix4,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { type FootSupport, measureSupport } from '../gestures/foot-support';
import { smooth } from '../gestures/retarget';
import { DEG, front, type Humanoid, type Rig } from '../gestures/rig';
import { type Leg, Stance } from '../gestures/stance';
import { ShiftLeg } from '../gestures/weight-shift';
import { GrabGaze } from './gaze';
import type { LimbAnchor, ScreenPoint } from './target';

const PITCH = 24 * DEG;
const WAIT = 0.18;
export const FOOT_LIFT = 0.25;
const identity = new Quaternion();

// Цель для обуви — лодыжка с независимым поворотом стопы, для острия —
// кончик в продолжении голени. Все измерения в системе координат Rig.
class Foot extends ShiftLeg {
  readonly from = new Vector3();
  readonly rotation = new Quaternion();
  readonly fromRotation = new Quaternion();
  readonly contact = new Vector3();
  readonly floor: number;
  private rawToRest: Matrix4;

  constructor(leg: Leg, support: FootSupport, rig: Rig, raw: Object3D) {
    super(leg, support);
    this.floor = leg.anchor.y + (support.point?.y ?? 0);
    this.rawToRest = rig.worldToRig().multiply(raw.matrixWorld).setPosition(0, 0, 0);
  }

  read(out: Vector3): void {
    const { foot } = this.leg;
    if (this.support.point) {
      out.copy(this.support.point).applyQuaternion(foot.world).add(foot.position);
    } else out.copy(foot.position);
  }

  capture(): void {
    this.read(this.from);
    this.fromRotation.copy(this.leg.foot.world);
  }

  grab(local: Vector3): void {
    this.contact.copy(local).applyMatrix4(this.rawToRest);
    if (this.support.point) this.contact.sub(this.support.point);
  }

  // Конечная стойка может меняться во время возврата, например при Stop.
  land(t: number): void {
    this.read(this.goal);
    this.goal.lerp(this.from, 1 - t);
    this.rotation.slerpQuaternions(this.fromRotation, this.leg.foot.world, t);
  }
}

export class FootPull {
  private feet: Foot[];
  private raised!: Foot;
  private support!: Foot;
  private arms;
  private gaze: GrabGaze;
  private origin: Vector3;
  private fromHips = new Vector3();
  private fromRotation = new Quaternion();
  private target = new Vector3();
  private cursor = new Vector3();
  private contact = new Vector3();
  private world = new Matrix4();
  private ray = new Vector3();
  private v = new Vector3();
  private turn = new Quaternion();
  private angles = new Euler();
  private chest = new Quaternion();
  private wait = 0;
  private balance = 0;
  private fromBalance = 0;
  anchor?: LimbAnchor;

  static create(rig: Rig, human: Humanoid, model: Object3D): FootPull | undefined {
    const { legs } = new Stance(rig);
    const l = human.rawHumanBones.leftFoot;
    const r = human.rawHumanBones.rightFoot;
    if (!l || !r || legs.length !== 2) return;
    try {
      const { supports, bounds } = measureSupport(rig, human, model, legs, PITCH);
      return new FootPull(
        rig,
        [new Foot(legs[0], supports[0], rig, l.node), new Foot(legs[1], supports[1], rig, r.node)],
        bounds,
      );
    } catch {
      console.warn('[Companion] Could not measure foot support');
      return;
    }
  }

  private constructor(
    private rig: Rig,
    feet: Foot[],
    readonly bounds: Box3[],
  ) {
    this.feet = feet;
    this.origin = rig.hips.offset.clone();
    this.gaze = new GrabGaze(rig);
    this.arms = (['left', 'right'] as const).map((side) => ({
      sign: side === 'left' ? 1 : -1,
      upper: rig.get(`${side}UpperArm`),
      lower: rig.get(`${side}LowerArm`),
    }));
  }

  private capture(): void {
    this.rig.readPose();
    this.fromHips.copy(this.rig.hips.offset);
    this.fromRotation.copy(this.rig.hips.local);
    for (const foot of this.feet) foot.capture();
  }

  start(anchor: LimbAnchor, point: ScreenPoint): void {
    this.capture();
    this.anchor = anchor;
    const i = anchor.name === 'leftFoot' ? 0 : 1;
    this.raised = this.feet[i];
    this.support = this.feet[1 - i];
    this.raised.grab(anchor.local);
    const { support, raised } = this;
    this.wait = support.from.y > support.floor + 0.0015 * support.leg.size ? WAIT : 0;
    this.cursor.copy(raised.contact).applyQuaternion(raised.fromRotation).add(raised.from);
    this.balance = 0;
    this.gaze.reset();
    this.move(point);
  }

  move(point: ScreenPoint): void {
    this.anchor?.goal(point, this.target);
  }

  release(elapsed: number): void {
    this.capture();
    this.fromBalance = this.balance;
    if (elapsed >= this.wait) this.wait = 0;
    this.reset();
  }

  reset(): void {
    this.anchor = undefined;
  }

  // Ограничиваем высоту и отведение относительно длины ноги. Выносим
  // стопу вперёд вдоль луча через курсор, чтобы сохранить точку касания.
  private aim(dt: number, camera: Camera): void {
    const { raised, target, cursor, world, v, ray, contact } = this;
    const size = raised.leg.size;
    this.rig.rigToWorld(world).invert();
    cursor.lerp(v.copy(target).applyMatrix4(world), 1 - Math.exp(-24 * dt));
    const height = MathUtils.clamp(cursor.y - raised.contact.y - raised.floor, 0, 0.65 * size);
    const lift = smooth(height / (0.42 * size));
    ray.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(world).sub(cursor).normalize();
    contact.copy(cursor);
    const forward = 0.23 * lift * size;
    if (ray.z > 0.4) contact.addScaledVector(ray, forward / ray.z);
    else contact.z += forward;
    if (!raised.support.point) {
      const pitch = raised.support.limitPitch(PITCH * lift, height);
      // Боковой наклон и разворот включаем только с запасом под подошвой.
      // При отведении ботинок следует за голенью, у пола снова стоит ровно.
      const { sign, anchor } = raised.leg;
      const outside = sign * (contact.x - raised.contact.x - anchor.x);
      const roll = sign * smooth(outside / (0.62 * size)) * smooth((height / size - 0.1) / 0.24);
      raised.rotation.setFromEuler(this.angles.set(pitch, 0.32 * roll, 0.48 * roll, 'YXZ'));
    }
  }

  private aimLeg(t: number): void {
    const { raised, support, contact, v } = this;
    const { goal, leg } = raised;
    const { size, anchor, sign } = leg;
    const rotation = raised.support.point ? leg.shin.world : raised.rotation;
    goal.copy(contact).sub(v.copy(raised.contact).applyQuaternion(rotation));
    goal.y = MathUtils.clamp(goal.y, raised.floor, raised.floor + size * 0.65);
    goal.x =
      sign *
      MathUtils.clamp(
        sign * goal.x,
        sign * support.goal.x + 0.14 * size,
        sign * anchor.x + 0.62 * size,
      );
    goal.z = MathUtils.clamp(goal.z, anchor.z - size * 0.15, anchor.z + size * 0.52);
    goal.lerp(raised.from, 1 - t);
  }

  private hold(elapsed: number, t: number): void {
    const { raised, support, rig, origin, turn } = this;
    const { hips } = rig;
    const { sign, size } = raised.leg;
    // Отложенный подъём существует только пока кнопка нажата. Выбранная
    // нога остаётся на месте до касания пола противоположной ногой.
    support.goal.copy(support.from);
    support.rotation.copy(support.fromRotation);
    if (this.wait) {
      const down = smooth(elapsed / this.wait);
      support.goal.y = MathUtils.lerp(support.from.y, support.floor, down);
      support.rotation.slerp(identity, down);
    }
    raised.rotation.slerp(raised.fromRotation, 1 - t);
    this.aimLeg(t);
    const height = (raised.goal.y - raised.floor) / size;
    const side = (sign * (raised.goal.x - raised.leg.anchor.x)) / size;
    this.balance = smooth(Math.max(height, side * 0.65) / 0.24);
    const bank = sign * this.balance * (0.045 + 0.12 * smooth(side / 0.55));
    hips.offset.copy(origin);
    hips.offset.x += (support.goal.x - origin.x) * 0.95 * this.balance;
    hips.offset.z += (support.goal.z - origin.z) * 0.65 * this.balance;
    hips.offset.y -= size * 0.009 * this.balance;
    hips.offset.lerp(this.fromHips, 1 - t);
    hips.local.copy(this.fromRotation).slerp(turn.setFromAxisAngle(front, bank), t);
  }

  private land(t: number): void {
    const { hips } = this.rig;
    // Сначала возвращаем поднятую ногу. Затем отпускаем опору, если
    // в исходном кадре Y успел поставить её в стороне от обычной стойки.
    const down = smooth(t / 0.68);
    const settle = smooth((t - 0.62) / 0.38);
    this.raised.land(down);
    this.support.land(this.wait ? down : settle);
    this.balance = this.fromBalance * (1 - smooth(t));
    hips.offset.lerp(this.fromHips, 1 - smooth(t));
    hips.local.slerp(this.fromRotation, 1 - smooth(t));
  }

  apply(dt: number, camera: Camera, elapsed: number, release: number | undefined): void {
    const { rig, raised, support, turn, chest } = this;
    const { hips, spine } = rig;
    const t = smooth((elapsed - this.wait) / FOOT_LIFT);
    chest.multiplyQuaternions(hips.local, spine.local);
    if (release !== undefined) this.land(release);
    else {
      this.aim(dt, camera);
      this.hold(elapsed, t);
    }
    hips.update();
    // Подстраиваем высоту под опорную ногу. Дальняя цель мыши никогда
    // не вытягивает опору и не тянет за собой весь скелет.
    hips.offset.y -= Math.max(0, support.drop());
    hips.update();
    support.place(support.rotation, 0);
    raised.place(raised.rotation, 0.48 * this.balance);
    if (raised.support.point && release === undefined) {
      // У острия нет независимого доворота стопы. Уточняем смещение
      // между точкой захвата на голени и кончиком после поворота голени.
      for (let i = 0; i < 3; i++) {
        this.v.copy(raised.contact).applyQuaternion(raised.leg.shin.world).add(raised.goal);
        if (this.v.distanceToSquared(this.contact) < 1e-8) break;
        this.aimLeg(t);
        raised.place(raised.rotation, 0.48 * this.balance);
      }
    }
    if (release !== undefined) return;
    const { sign, size } = raised.leg;
    const weight = this.balance;
    chest.premultiply(turn.setFromAxisAngle(front, sign * weight * 0.11));
    spine.local.copy(hips.local).invert().multiply(chest);
    // Противоположная рука служит противовесом. На стороне поднятой
    // ноги локоть согнут сильнее и ладонь немного выведена вперёд.
    const side = smooth((sign * (raised.goal.x - raised.leg.anchor.x)) / (0.55 * size));
    for (const arm of this.arms) {
      const same = sign === arm.sign;
      const down = same ? 0.79 - 0.18 * side : 0.28 - 0.22 * side;
      const bend = same ? 0.78 : 0.32;
      turn.setFromEuler(this.angles.set(-0.15, -arm.sign * 0.14, -arm.sign * down, 'XYZ'));
      arm.upper?.local.slerp(turn, weight * 0.92);
      turn.setFromEuler(this.angles.set(-arm.sign * 0.13, -arm.sign * bend, 0));
      arm.lower?.local.slerp(turn, weight * 0.92);
    }
    for (const joint of rig.joints) joint.update();
    this.gaze.lookAt(raised.leg.foot.position, size, dt, weight * 0.55);
  }
}
