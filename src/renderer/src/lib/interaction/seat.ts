import { type Box3, type Camera, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { type Humanoid, type Rig, front, left, up } from '../gestures/rig';
import { Stance } from '../gestures/stance';
import type { Torso } from '../gestures/torso';
import { ArmIK } from './arm';
import { smooth } from '../gestures/retarget';
import type { SeatProbe } from '../../../../preload/avatar-interaction';

// Одна поза в системе Rig, опора под серединой таза.
// Сторону и размер модели задаёт обычный transform хоста.
export class SeatPose {
  private legs;
  private arms;
  private origin: Vector3;
  private contact: Vector3;
  private size: number;
  private top: Vector3;
  private screen = new Matrix4();
  private v = new Vector3();
  private q = new Quaternion();
  private readonly palmTurn = new Quaternion().setFromAxisAngle(left, 0.4);
  private angles = new Euler(0, 0, 0, 'YXZ');

  constructor(
    private rig: Rig,
    human: Humanoid,
    bounds: Box3[],
    torso?: Torso,
  ) {
    // Слой создаёт позу только после успешного измерения обеих ног.
    this.legs = new Stance(rig).legs;
    const [l, r] = this.legs;
    this.size = (l.size + r.size) / 2;
    this.origin = rig.hips.offset.clone();
    this.contact = l.thigh.position.clone().lerp(r.thigh.position, 0.5);
    // У некоторых моделей голень почти вдвое длиннее бедра,
    // поэтому высоту посадки рассчитываем только по длине бёдер.
    this.contact.y -= 0.095 * (l.a + r.a);
    this.top = this.contact.clone().setY(bounds[0].max.y);
    torso?.update();
    this.arms = (['left', 'right'] as const).map((side, i) => {
      const arm = ArmIK.create(rig, human, side);
      if (!arm) return;
      arm.grab(this.v.set(0, 0, 0));
      // В нейтральной позе передняя поверхность бедра станет верхней.
      // Берём сечение под пальцами из готовых обмеров, с ограничением для юбок.
      let padding = 0;
      if (torso && arm.fingers.length) {
        const { thigh, shin, a } = this.legs[i];
        const p = this.v.lerpVectors(thigh.position, shin.position, 0.65);
        const depth = torso.size * torso.push(torso.local(p, this.direction), 0, front);
        padding = Math.min(0.02 * this.size, Math.max(0, depth - 0.18 * a));
      }
      return { arm, padding };
    });
  }

  // Проекция нейтральной модели стабильна при раскачивании на весу.
  probe(camera: Camera, width: number, height: number): SeatProbe | null {
    this.rig
      .rigToWorld(this.screen)
      .premultiply(camera.matrixWorldInverse)
      .premultiply(camera.projectionMatrix);
    const p = this.v.copy(this.contact).applyMatrix4(this.screen);
    const x = ((1 + p.x) * width) / 2;
    const y = ((1 - p.y) * height) / 2;
    const above = y - ((1 - this.v.copy(this.top).applyMatrix4(this.screen).y) * height) / 2;
    if (above <= 0) return null;
    return { x, y, above: above * 1.03, below: above * 1.06, halfWidth: above * 0.2 };
  }

  apply(t: number, gestureWeight: number): void {
    const { rig, q, v, angles, size } = this;
    const sway = Math.sin(t * 1.25);
    const swing = 0.14 * Math.sin(t * 3.4) + 0.04 * Math.sin(t * 2.45);
    // Таз устойчив относительно края, грудь и голова продолжают дышать
    // и двигаться. Лёгкий поворот делает сгиб ног видимым анфас.
    rig.hips.offset.copy(this.origin);
    rig.hips.local.setFromEuler(angles.set(0, 0.32, 0));
    rig.spine.local.multiply(q.setFromEuler(angles.set(0.055, -0.19, 0.018 * sway)));
    rig.head.local.multiply(q.setFromEuler(angles.set(-0.04, -0.1, -0.018 * sway)));
    for (const joint of rig.joints) joint.update();

    for (const [i, leg] of this.legs.entries()) {
      const { thigh, shin, foot, sign } = leg;
      // Бёдра почти горизонтальны, голени чуть по-разному отклонены
      // от вертикали. Углы рассчитаны от продольной оси самой кости.
      const yaw = 0.32 + sign * 0.012;
      v.set(0, -0.08, 1).normalize();
      q.setFromUnitVectors(this.axis(shin.offset), v);
      thigh.setWorld(q.premultiply(this.yaw(yaw)));
      const a = -0.12 + sign * (0.1 + swing);
      v.set(0.018 * sign, -Math.cos(a), Math.sin(a)).normalize();
      q.setFromUnitVectors(this.axis(foot.offset), v);
      shin.setWorld(q.premultiply(this.yaw(yaw)));
      foot.setWorld(q.setFromEuler(angles.set(0.34 - 0.45 * a, yaw + sign * 0.07, 0)));

      const support = this.arms[i];
      if (!support) continue;
      const { arm, padding } = support;
      // ArmIK целится запястьем. Оставляем место под согнутые пальцы
      // и немного поворачиваем ладонь к бедру до примеси речевого жеста.
      v.lerpVectors(thigh.position, shin.position, 0.55 + 0.05 * sign);
      // На объёмном бедре делим добавку между подъёмом запястья и поворотом кисти.
      const fingerFloor = v.y + 0.22 * leg.a + 2 * padding;
      v.y += 0.16 * size;
      v.x += 0.04 * size * sign;
      // Не тянем сквозь бедро руку, которая в стоячей позе висит вдоль
      // тела. Поднятая для речи рука возвращается к уже рассчитанной позе D.
      const raised = smooth((arm.hand.position.y - v.y + 0.06 * size) / (0.18 * size));
      const weight = raised * Math.min(1, gestureWeight);
      v.y += padding;
      arm.solve(v, front);
      arm.hand.local.multiply(this.palmTurn);
      // Под средними фалангами оставляем место для кончиков. Если согнутый
      // мизинец опускается ниже, разворачиваем ладонь и разгибаем запястье.
      arm.hand.update();
      let lift = 0;
      for (const finger of arm.fingers) {
        finger.update();
        lift = Math.max(lift, fingerFloor - finger.position.y);
      }
      if (lift > 0) {
        const angle = Math.min(0.35, lift / (0.1 * size));
        arm.hand.local.multiply(q.setFromEuler(angles.set(angle, 0, sign * angle)));
      }
      if (weight > 0) {
        for (const joint of [arm.upper, arm.lower, arm.hand]) {
          joint.local.slerp(joint.base, weight);
        }
      }
    }
  }

  private direction = new Vector3();
  private rotation = new Quaternion();

  private axis(offset: Vector3): Vector3 {
    return this.direction.copy(offset).normalize();
  }

  private yaw(angle: number): Quaternion {
    return this.rotation.setFromAxisAngle(up, angle);
  }
}
