import { type Camera, type Object3D, Quaternion, Vector3 } from 'three';
import type { SpeechPosition } from '../../../../preload/speech-audio';
import { Gaze } from './gaze';
import { HandClearance } from './hand-clearance';
import type { Conversation } from './leg-playback';
import { PoseFilter, type PoseSample } from './poses';
import { smooth } from './retarget';
import { type Humanoid, Rig } from './rig';
import { Stance } from './stance';
import { WeightShift } from './weight-shift';

export interface PoseSource {
  read(time: SpeechPosition | null): PoseSample | undefined;
  dispose(): void;
}

export class GestureLayer {
  private rig: Rig;
  private filter: PoseFilter;
  private stance: Stance;
  private legs?: WeightShift;
  private gaze: Gaze;
  private clearance?: HandClearance;
  private source: PoseSource;
  private saved = false;
  private releaseDuration = 0;
  private releaseElapsed = 0;
  private inTail = false;
  private last: Quaternion[];
  private translation = new Vector3();
  private origin = new Vector3();
  private shift = new Vector3();
  receiving = false;
  weight = 0;

  constructor(human: Humanoid, bind: (filter: PoseFilter) => PoseSource, model?: Object3D) {
    this.rig = new Rig(human);
    this.filter = new PoseFilter(this.rig);
    this.stance = new Stance(this.rig);
    this.gaze = new Gaze(this.rig);
    if (model) {
      this.clearance = HandClearance.create(this.rig, human, model);
      this.legs = WeightShift.create(this.rig, human, model, this.stance.legs);
    }
    this.last = this.rig.joints.map(() => new Quaternion());
    this.source = bind(this.filter);
  }

  owns(node: Object3D): boolean {
    return this.rig.joints.some((j) => j.node === node);
  }

  restore(): void {
    if (this.saved) this.rig.restore();
    this.saved = false;
  }

  reset(): void {
    this.restore();
    this.stance.reset();
    this.legs?.reset();
    this.clearance?.reset();
    this.weight = 0;
    this.receiving = false;
    this.inTail = false;
    this.releaseDuration = 0;
    this.releaseElapsed = 0;
    this.source.read(null);
  }

  dispose(): void {
    this.restore();
    this.source.dispose();
  }

  apply(
    time: SpeechPosition | null,
    dt: number,
    camera?: Camera,
    conversation: Conversation = 'idle',
  ): void {
    const sample = this.source.read(time);
    const rig = this.rig;
    const shifting = this.legs?.advance(time, dt, sample, camera, conversation);
    // При Stop вес может за кадр упасть до нуля, а при догоне меток
    // устройства — вырасти сразу на несколько кадров. Предел 1/0,3 с
    // выше максимальной скорости D (1,5/0,5 с), штатная кривая не меняется.
    // Для входа всегда берём текущую цель, для выхода движемся от видимой
    // позы к новой. Ни удержания, ни проигрывания старого блока.
    const step = dt / 0.3;
    const target = Math.min(sample?.weight ?? 0, this.weight + step);
    // У обычного конца уже есть выход за 22 кадра. При обрыве потока
    // начнём отдавать позу с нулевой скоростью изменения веса. 450 мс
    // дают максимум 1,5 / 0,45 = 1 / 0,3. При Stop сохраняем быстрый выход.
    if (this.receiving && !sample && !this.inTail) {
      this.releaseDuration = time?.running ? 0.45 : 0.3;
      this.releaseElapsed = 0;
    }
    this.inTail = !!time && time.position >= time.duration;
    this.receiving = target > 0;
    const drop = this.weight - target;
    let remainder = drop > step ? 1 - step / drop : 0;
    if (this.releaseElapsed < this.releaseDuration) {
      // Доля от предыдущего кадра, а не от застывшей цели. Даже если
      // данные вернулись сразу, уже движемся к новой позе по часам звука.
      const was = smooth(1 - this.releaseElapsed / this.releaseDuration);
      this.releaseElapsed += dt;
      const left = smooth(1 - this.releaseElapsed / this.releaseDuration);
      remainder = Math.max(remainder, left / was);
    }
    this.weight = target + remainder * drop;
    if (!this.weight) {
      this.releaseDuration = 0;
      this.stance.reset();
      this.clearance?.reset();
      if (!shifting) return;
    }
    rig.save();
    this.saved = true;
    if (this.weight) this.gestures(sample, dt, target, remainder);
    // Как и коррекция кистей, ноги не попадают в историю D и позу следующего кадра.
    if (shifting) this.legs?.apply();
    rig.write();
  }

  private gestures(
    sample: PoseSample | undefined,
    dt: number,
    target: number,
    remainder: number,
  ): void {
    const rig = this.rig;
    this.origin.copy(rig.hips.offset);
    if (sample && target) this.pose(sample, dt, target);
    else this.stance.reset();
    this.shift.subVectors(rig.hips.offset, this.origin);
    if (remainder) {
      this.shift.lerp(this.translation, remainder);
      rig.hips.offset.copy(this.origin).add(this.shift);
    }
    this.translation.copy(this.shift);
    for (let i = 0; i < rig.joints.length; i++) {
      const q = rig.joints[i].local;
      if (remainder) q.slerp(this.last[i], remainder);
      this.last[i].copy(q);
    }
    // Поправка остаётся локальной. В память перехода записана исходная поза D.
    this.clearance?.apply(dt, this.weight);
  }

  private pose(sample: PoseSample, dt: number, weight: number): void {
    const rig = this.rig;
    this.gaze.capture();
    const { a, b, fraction } = sample;
    for (let j = 0; j < this.filter.joints.length; j++) {
      this.filter.joints[j].local.slerpQuaternions(a.rotations[j], b.rotations[j], fraction);
    }
    this.stance.apply(sample, dt);
    rig.hips.offset.lerp(this.origin, 1 - weight);
    for (let i = 0; i < rig.joints.length; i++) {
      const joint = rig.joints[i];
      joint.local.slerp(joint.base, 1 - weight);
    }
    this.gaze.align(weight);
  }
}
