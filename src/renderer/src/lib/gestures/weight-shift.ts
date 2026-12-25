import {
  type Box3,
  type Camera,
  MathUtils,
  Matrix4,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';
import type { SpeechPosition } from '../../../../preload/speech-audio';
import { type FootSupport, measureSupport } from './foot-support';
import type { LegState } from './leg-motion';
import { type Conversation, LegPlayback } from './leg-playback';
import type { PoseSample } from './poses';
import { smooth } from './retarget';
import { DEG, front, type Humanoid, left, type Rig } from './rig';
import type { Leg } from './stance';

// Проецируем нейтральную голову и обе стопы, включая обувь. Подъём пятки
// и покачивание головы не меняют кадрирование.
export class FullBodyFrame {
  private corners: Vector3[] = [];
  private point = new Vector3();
  private matrix = new Matrix4();
  private inside = false;

  constructor(
    private rig: Rig,
    bounds: Box3[],
  ) {
    for (const { min, max } of bounds)
      for (const x of [min.x, max.x])
        for (const y of [min.y, max.y])
          for (const z of [min.z, max.z]) this.corners.push(new Vector3(x, y, z));
  }

  // Для начала шага нужен запас 1% с каждой стороны. Посадке достаточно
  // целиком видимой модели, даже если обувь вплотную к краю кадра.
  visibleForSteps(camera: Camera): boolean {
    this.inside = this.fits(camera, this.inside ? 1 : 0.98);
    return this.inside;
  }

  fits(camera: Camera, edge = 1): boolean {
    camera.updateWorldMatrix(true, false);
    this.rig
      .rigToWorld(this.matrix)
      .premultiply(camera.matrixWorldInverse)
      .premultiply(camera.projectionMatrix);
    return this.corners.every((p) => {
      const { x, y, z } = this.point.copy(p).applyMatrix4(this.matrix);
      return Math.abs(x) <= edge && Math.abs(y) <= edge && Math.abs(z) <= 1;
    });
  }
}

function normal(v: Vector3, axis: Vector3): Vector3 {
  return v.addScaledVector(axis, -v.dot(axis));
}

export class ShiftLeg {
  private end: Vector3;
  private b: number;
  private minReach: number;
  private maxReach: number;
  readonly goal = new Vector3();
  private pitch = 0;
  private pole = new Vector3();
  private axis = new Vector3();
  private dir = new Vector3();
  private bend = new Vector3();
  private side = new Vector3();
  private v = new Vector3();
  private turn = new Quaternion();
  private thighBase = new Quaternion();
  private shinBase = new Quaternion();
  private footBase = new Quaternion();

  constructor(
    readonly leg: Leg,
    readonly support: FootSupport,
  ) {
    this.end = leg.foot.offset.clone();
    if (support.point) this.end.add(support.point);
    this.b = this.end.length();
    this.minReach = reach(leg.a, this.b, 150);
    this.maxReach = reach(leg.a, this.b, 2);
  }

  // При наклоне в воздухе лодыжка остаётся на исходной дуге O+.
  // Длинный носок ограничивает угол, не меняя высоту шага и положение таза.
  prepare(state: LegState, index: number): number {
    const { anchor } = this.leg;
    const { point, limitPitch } = this.support;
    const step = state.feet[index];
    this.goal.copy(anchor).add(step);
    if (point) this.goal.add(point);
    this.pitch = !point && state.foot === index && step.y > 0 ? limitPitch(state.pitch, step.y) : 0;
    return step.y * 0.49;
  }

  drop(): number {
    const { thigh } = this.leg;
    thigh.update();
    const d = this.v.subVectors(thigh.position, this.goal);
    return d.y - Math.sqrt(Math.max(0, this.maxReach ** 2 - d.x ** 2 - d.z ** 2));
  }

  apply(sway: number, blend: number): void {
    const { thigh, shin, foot, sign } = this.leg;
    if (blend < 1) {
      this.thighBase.copy(thigh.local);
      this.shinBase.copy(shin.local);
      this.footBase.copy(foot.local);
    }
    this.place(this.pitch, 0.08 * Math.max(0, -sign * sway));
    if (blend < 1) {
      thigh.local.slerp(this.thighBase, 1 - blend);
      shin.local.slerp(this.shinBase, 1 - blend);
      foot.local.slerp(this.footBase, 1 - blend);
    }
  }

  // Шаг Y задаёт только наклон носка. Для ручного захвата удерживаем
  // полный поворот опорной стопы, включая исходный разворот обуви.
  place(rotation: number | Quaternion, outward: number): void {
    const { thigh, shin, foot } = this.leg;
    thigh.local.identity();
    shin.local.identity();
    foot.local.identity();
    this.fit(outward);
    if (this.support.point) foot.update();
    else
      foot.setWorld(
        typeof rotation === 'number' ? this.turn.setFromAxisAngle(left, rotation) : rotation,
      );
  }

  // Двухзвенная IK. У острия второе звено доходит до кончика и стопа
  // сохраняет нейтральный локальный поворот. Сгиб не переворачиваем
  // при почти выпрямленной ноге, ограничивая боковое отклонение колена.
  private fit(outward: number): void {
    const { thigh, shin, sign, a } = this.leg;
    const { axis, dir, pole, bend, side, turn, v, end, b } = this;
    thigh.update();
    shin.update();
    axis.copy(end).applyQuaternion(shin.world).add(shin.position).sub(thigh.position).normalize();
    dir.subVectors(this.goal, thigh.position);
    const d = MathUtils.clamp(dir.length(), this.minReach, this.maxReach);
    dir.normalize();
    pole.set(sign * outward, 0, 1).normalize();
    normal(bend.copy(pole), axis).normalize();
    side.crossVectors(axis, bend).normalize();
    normal(v.subVectors(shin.position, thigh.position), axis);
    const f = Math.max(0.025 * (a + b), v.dot(bend));
    bend
      .multiplyScalar(f)
      .addScaledVector(side, MathUtils.clamp(v.dot(side), -0.65 * f, 0.65 * f))
      .normalize()
      .applyQuaternion(turn.setFromUnitVectors(axis, dir));
    normal(pole, dir).normalize();
    if (bend.dot(pole) < 0.25) bend.addScaledVector(pole, 0.25 - bend.dot(pole)).normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const knee = side
      .copy(dir)
      .multiplyScalar(along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)))
      .normalize();
    v.subVectors(shin.position, thigh.position).normalize();
    thigh.setWorld(turn.setFromUnitVectors(v, knee).multiply(thigh.world));
    shin.update();
    v.copy(end).applyQuaternion(shin.world).normalize();
    dir.multiplyScalar(d).add(thigh.position).sub(shin.position).normalize();
    shin.setWorld(turn.setFromUnitVectors(v, dir).multiply(shin.world));
  }
}

function reach(a: number, b: number, degrees: number): number {
  return Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(degrees * DEG));
}

// В середине стойки сохраняем исходный перенос веса. Ближе к краю
// плавно замедляем таз, оставляя по 6% ширины до каждой лодыжки.
function limitSway(x: number, center: number, width: number): number {
  const delta = x - center;
  const start = 0.32 * width;
  if (width <= 0 || Math.abs(delta) <= start) return x;
  const room = 0.12 * width;
  return center + Math.sign(delta) * (start + room * Math.tanh((Math.abs(delta) - start) / room));
}

export class WeightShift {
  private frame: FullBodyFrame;
  private playback?: LegPlayback;
  private scale: number;
  private stanceWidth: number;
  private maxNarrowing: number;
  private transition = 0;
  private blend = 0;
  private legs: ShiftLeg[];
  private origin: Vector3;
  private offset = new Vector3();
  private rotation = new Quaternion();
  private torso = new Quaternion();

  static create(
    rig: Rig,
    human: Humanoid,
    model: Object3D,
    legs: readonly Leg[],
  ): WeightShift | undefined {
    if (legs.length !== 2) return;
    try {
      return new WeightShift(rig, human, model, legs);
    } catch {
      console.warn('[OpenANI] Could not measure foot support, keeping original stance');
      return;
    }
  }

  private constructor(
    private rig: Rig,
    human: Humanoid,
    model: Object3D,
    legs: readonly Leg[],
  ) {
    const { size, supports, bounds } = measureSupport(rig, human, model, legs);
    this.frame = new FullBodyFrame(rig, bounds);
    this.scale = size / 0.875;
    // Сохраняем хотя бы 60% исходной стойки и зазор между ботинками.
    // При тесной исходной позе запрещаем только дальнейшее сближение.
    this.stanceWidth = legs[0].anchor.x - legs[1].anchor.x;
    const gap = bounds[1].min.x - bounds[2].max.x;
    this.maxNarrowing = Math.max(0, Math.min(0.4 * this.stanceWidth, gap - 0.015 * size));
    this.legs = legs.map((leg, i) => new ShiftLeg(leg, supports[i]));
    this.origin = rig.hips.offset.clone();
  }

  reset(): void {
    this.playback = undefined;
    this.transition = this.blend = 0;
  }

  advance(
    time: SpeechPosition | null,
    dt: number,
    sample: PoseSample | undefined,
    camera: Camera | undefined,
    conversation: Conversation,
  ): boolean {
    const visible = camera && this.frame.visibleForSteps(camera);
    if (!visible && !this.playback) return false;
    this.transition = MathUtils.clamp(this.transition + (visible ? dt : -dt) / 0.3, 0, 1);
    if (!this.transition) {
      this.reset();
      return false;
    }
    this.blend = smooth(this.transition);
    this.playback ??= new LegPlayback(this.scale, this.maxNarrowing);
    this.playback.advance(
      time,
      dt,
      visible ? sample?.legAt : undefined,
      visible ? conversation : 'busy',
    );
    return true;
  }

  apply(): void {
    if (!this.playback) return;
    const { hips, spine } = this.rig;
    const state = this.playback.state;
    const { shift, feet, bank, engage, soften, absorb } = state;
    const a = this.legs[0].prepare(state, 0);
    const b = this.legs[1].prepare(state, 1);
    const width = this.legs[0].leg.thigh.offset.x - this.legs[1].leg.thigh.offset.x;
    const correction = width > 0.02 ? MathUtils.clamp((a - b) / width, -0.115, 0.115) : 0;
    const load = Math.max(
      engage,
      smooth(Math.max(feet[0].length(), feet[1].length()) / (0.022 * this.scale)),
    );

    // Сохраняем мировой поворот верха после D, включая осанку и взгляд.
    this.torso.multiplyQuaternions(hips.local, spine.local);
    this.offset.copy(hips.offset);
    this.rotation.copy(hips.local);
    hips.offset.copy(this.origin).add(shift);
    const sum = feet[0].x + feet[1].x;
    const stance = this.stanceWidth + feet[0].x - feet[1].x;
    hips.offset.x = this.origin.x + limitSway(shift.x + 0.38 * sum, 0.5 * sum, stance);
    hips.offset.z += 0.38 * (feet[0].z + feet[1].z);
    hips.offset.y += (a + b) * 0.5 - 0.004 * this.scale * load;
    hips.local.setFromAxisAngle(front, bank + correction);
    hips.update();
    // Плавно подходим к пределу вытяжения ноги, оставляя
    // небольшой сгиб колена. Пик амортизации через три кадра после касания.
    const drop = Math.max(this.legs[0].drop(), this.legs[1].drop());
    const hard = Math.max(0, drop);
    const k = 0.003 * this.scale;
    const x = drop + 0.5 * k;
    const soft = soften ? Math.max(0, x) + k * Math.log1p(Math.exp(-Math.abs(x) / k)) : hard;
    hips.offset.y -= MathUtils.lerp(hard, soft, soften) + 0.0038 * this.scale * absorb;
    hips.update();
    const sway = MathUtils.clamp((hips.offset.x - this.origin.x) / (0.052 * this.scale), -1, 1);
    for (const leg of this.legs) leg.apply(sway, this.blend);
    hips.offset.lerp(this.offset, 1 - this.blend);
    hips.local.slerp(this.rotation, 1 - this.blend);
    spine.local.copy(hips.local).invert().multiply(this.torso);
  }
}
