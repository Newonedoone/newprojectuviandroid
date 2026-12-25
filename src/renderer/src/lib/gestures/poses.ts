import { Quaternion, Vector3 } from 'three';
import type { LegPose } from './leg-motion';
import { expRotation, logRotation, Retarget, smooth, stride } from './retarget';
import { type Joint, type Rig } from './rig';
import type { BodyPoses } from '../../../../preload/openani';

export interface Pose {
  rotations: Quaternion[];
  hips: Quaternion;
  offset: Vector3;
  sampled?: boolean;
}

export interface PoseSample {
  a: Pose;
  b: Pose;
  fraction: number;
  weight: number;
  legAt?: (frame: number) => LegPose | undefined;
}

// Симметричный фильтр Савицкого — Голея, квадратичная аппроксимация.
// Сумма 21 сокращается при нормализации. Нет сдвига по времени.
const kernel = [-2, 3, 6, 7, 6, 3, -2];

// Фильтр работает по каждому отсчёту генератора, независимо от FPS экрана.
// В кадре остаётся лишь интерполяция пары готовых поз.
export class PoseFilter {
  private retarget: Retarget;
  readonly joints: Joint[];
  private neutral: Quaternion[];
  private current: Quaternion[];
  private gap: Quaternion[];
  private previous: Vector3[];
  private last?: Pose;
  private arms: number[];
  private neighbors: { raw: Pose; output: Pose }[] = [];
  private v = new Vector3();
  private tmp = new Quaternion();
  private identity = new Quaternion();

  constructor(rig: Rig) {
    this.retarget = new Retarget(rig);
    this.joints = this.retarget.bindings.map((b) => b.joint);
    const shoulders = [rig.get('leftShoulder'), rig.get('rightShoulder')];
    this.arms = this.retarget.bindings.flatMap((b, i) =>
      b.arm && !shoulders.includes(b.joint) ? [i] : [],
    );
    this.neutral = this.joints.map(() => new Quaternion());
    this.current = this.joints.map(() => new Quaternion());
    this.gap = this.joints.map(() => new Quaternion());
    this.previous = this.joints.map(() => new Vector3());
  }

  reset(): void {
    this.last = undefined;
    this.neighbors.length = 0;
  }

  // Соседние порции приходят до показа или прямо на стыке. Используем
  // только уже доступные позы. Выданные в кадр отсчёты больше не меняем.
  // Для компенсации стыка в prepare остаётся исходная последовательность D.
  smoothArms(poses: Pose[]): Pose[] {
    const window = this.neighbors;
    return poses.map((raw) => {
      const output = { ...raw, rotations: raw.rotations.slice() };
      window.push({ raw, output });
      if (window.length < kernel.length) return output;
      const center = window[3];
      if (!center.output.sampled) {
        for (const j of this.arms) {
          const ref = center.raw.rotations[j];
          let x = 0,
            y = 0,
            z = 0,
            w = 0;
          for (let k = 0; k < kernel.length; k++) {
            const q = window[k].raw.rotations[j];
            // q и -q задают одно вращение. Суммируем в полусфере центра.
            const scale = ref.dot(q) < 0 ? -kernel[k] : kernel[k];
            x += scale * q.x;
            y += scale * q.y;
            z += scale * q.z;
            w += scale * q.w;
          }
          center.output.rotations[j] = new Quaternion(x, y, z, w).normalize();
        }
      }
      window.shift();
      return output;
    });
  }

  prepare(data: BodyPoses, first: number, end: number): Pose[] {
    const { poses, anchor, rest, origin } = data;
    const length =
      this.v.fromArray(rest, 54 * 3).length() + this.v.fromArray(rest, 55 * 3).length();
    if (!(length > 1e-5)) throw Error('Invalid source leg length');
    if (!this.last) this.retarget.rotations(rest, 0, this.neutral);
    const result: Pose[] = [];
    for (let i = -1; i < poses.length / stride; i++) {
      const t = first + i;
      // В начале и конце речи огибающая меняет только коэффициент сглаживания.
      const k = 0.57 + 0.43 * smooth(Math.min((t + 1) / 7, (end + 22 - t) / 22));
      const offset = i * stride;
      this.retarget.rotations(i < 0 ? anchor : poses, Math.max(0, offset), this.current);
      const rotations: Quaternion[] = [];
      for (let j = 0; j < this.joints.length; j++) {
        const neutral = this.neutral[j],
          q = this.current[j],
          prev = this.previous[j];
        logRotation(this.tmp.copy(neutral).invert().multiply(q), this.v);
        prev.lerp(this.v, !this.last && i < 0 ? 1 : k);
        q.multiplyQuaternions(neutral, expRotation(prev, this.tmp));
        if (i < 0) {
          if (this.last) this.gap[j].copy(this.last.rotations[j]).multiply(q.invert());
          else this.gap[j].identity();
        } else {
          // Длина стыка не зависит от обрезки последнего окна.
          const out = new Quaternion().slerpQuaternions(
            this.identity,
            this.gap[j],
            smooth(1 - (i + 1) / 9),
          );
          rotations.push(out.multiply(q));
        }
      }
      if (i < 0) continue;
      const h = offset + 183;
      const hips = new Quaternion(poses[h + 1], poses[h + 2], poses[h + 3], poses[h]).normalize();
      const delta = new Vector3()
        .fromArray(poses, offset)
        .sub(this.v.fromArray(origin))
        .divideScalar(length);
      result.push({ rotations, hips, offset: delta });
    }
    this.last = result.at(-1);
    return result;
  }
}
