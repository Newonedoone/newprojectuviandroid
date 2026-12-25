import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { DEG, front, type Joint, type Rig } from '../gestures/rig';

// Как в WristGlance v3, смягчаем оба угла уже после ограничения.
// Наклон головы и скорость слежения при этом не меняются.
const EYE_GAIN = 0.5;

export class GrabGaze {
  private neck?: Joint;
  private eyes: Joint[];
  private v = new Vector3();
  private angles = new Euler(0, 0, 0, 'YXZ');
  private turn = new Quaternion();
  private yaw = 0;
  private pitch = 0;

  constructor(private rig: Rig) {
    this.neck = rig.get('neck');
    const left = rig.get('leftEye');
    const right = rig.get('rightEye');
    this.eyes = left && right ? [left, right] : [];
  }

  reset(): void {
    this.yaw = this.pitch = 0;
  }

  // Следим за фактическим положением сустава. Дальний курсор за пределами окна уже
  // не меняет взгляд. Небольшое запаздывание головы относительно глаз.
  lookAt(target: Vector3, length: number, dt: number, weight = 1): void {
    const { rig, v, angles, turn } = this;
    v.subVectors(target, rig.head.position).divideScalar(length);
    const yaw = Math.atan2(v.x, Math.max(0.35, v.z));
    const pitch = -Math.atan2(v.y - 0.1, Math.max(0.4, Math.hypot(v.x, v.z)));
    const alpha = 1 - Math.exp(-10 * dt);
    this.yaw += (MathUtils.clamp(yaw * 0.63, -32 * DEG, 32 * DEG) - this.yaw) * alpha;
    this.pitch += (MathUtils.clamp(pitch * 0.52, -21 * DEG, 30 * DEG) - this.pitch) * alpha;
    const head = rig.head;
    // Учитываем уже имеющийся поворот от корпуса и речевых жестов.
    v.copy(front).applyQuaternion(head.world);
    const y = (this.yaw - Math.atan2(v.x, v.z)) * weight;
    const p = (this.pitch + Math.asin(MathUtils.clamp(v.y, -1, 1))) * weight;
    const share = this.neck ? 0.37 : 0;
    if (this.neck) this.neck.local.multiply(turn.setFromEuler(angles.set(p * share, y * share, 0)));
    head.local.multiply(turn.setFromEuler(angles.set(p * (1 - share), y * (1 - share), 0)));
    const eyePitch = MathUtils.clamp(pitch - this.pitch, -8 * DEG, 9 * DEG);
    const eyeYaw = MathUtils.clamp(yaw - this.yaw, -12 * DEG, 12 * DEG);
    turn.setFromEuler(angles.set(eyePitch * EYE_GAIN, eyeYaw * EYE_GAIN, 0));
    for (const eye of this.eyes) eye.local.slerp(turn, weight);
  }
}
