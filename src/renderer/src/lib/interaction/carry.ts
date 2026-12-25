import { type Camera, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { smooth } from '../gestures/retarget';
import { type Joint, type Rig } from '../gestures/rig';

/** Окно уже сдвинулось. Суммируем пройденные DIP между кадрами, чтобы
 * наклон не зависел от плотности дисплея или числа событий мыши. */
export class CarryPose {
  private torso: number;
  private chest?: Joint;
  private neck?: Joint;
  private sides;
  private screen = new Matrix4();
  private axis = new Vector3();
  private head = new Vector3();
  private turn = new Quaternion();
  private angles = new Euler(0, 0, 0, 'YXZ');
  private phase = 0;
  private dx = 0;
  private lean = 0;

  constructor(private rig: Rig) {
    this.torso = rig.head.position.distanceTo(rig.hips.position);
    this.chest = rig.get('chest') ?? rig.get('upperChest');
    this.neck = rig.get('neck');
    this.sides = (['left', 'right'] as const).map((side) => ({
      sign: side === 'left' ? 1 : -1,
      arm: rig.get(`${side}UpperArm`),
      forearm: rig.get(`${side}LowerArm`),
      thigh: rig.get(`${side}UpperLeg`),
      shin: rig.get(`${side}LowerLeg`),
      foot: rig.get(`${side}Foot`),
    }));
  }

  move(dx: number): void {
    this.dx += dx;
  }

  reset(): void {
    this.lean = this.phase = this.dx = 0;
  }

  apply(dt: number, camera: Camera): void {
    const speed = this.dx / Math.max(dt, 0.001);
    this.dx = 0;
    this.lean += (MathUtils.clamp(speed / 900, -1, 1) - this.lean) * (1 - Math.exp(-10 * dt));
    this.phase += 4.2 * dt;
    const { rig, lean, angles, torso } = this;
    camera.updateWorldMatrix(true, false);
    rig.rigToWorld(this.screen).premultiply(camera.matrixWorldInverse);
    this.head.copy(rig.head.position).applyMatrix4(this.screen);
    // Наклон вокруг луча камеры работает и для аватара, стоящего боком.
    const m = this.screen.elements;
    this.axis.set(m[2], m[6], m[10]).normalize();
    this.turn.setFromAxisAngle(this.axis, -0.22 * lean);
    rig.hips.local.setFromEuler(angles.set(0.55, 0.52 + 0.1 * lean, 0)).premultiply(this.turn);
    rig.hips.offset.y += 0.14 * torso;
    rig.hips.offset.z -= 0.045 * torso;
    rig.spine.local.setFromEuler(angles.set(this.chest ? 0.13 : 0.21, -0.04, 0));
    this.chest?.local.setFromEuler(angles.set(0.08, -0.06, 0));
    this.neck?.local.setFromEuler(angles.set(-0.26, -0.12, 0));
    rig.head.local
      .setFromEuler(angles.set(this.neck ? -0.39 : -0.65, this.neck ? -0.18 : -0.3, 0.07 * lean))
      .multiply(rig.head.base);

    const swing = 0.055 * Math.sin(this.phase);
    for (const { sign, arm, forearm, thigh, shin, foot } of this.sides) {
      arm?.local.setFromEuler(angles.set(-0.88, -sign * 0.08, -sign * 1.01 + 0.06 * swing));
      forearm?.local.setFromEuler(angles.set(-sign * 0.08, -sign * 0.32, 0));
      // Свободные ноги заменяют компенсацию поворота таза в stabilizeLegs.
      thigh?.local.setFromEuler(angles.set(-0.5 - sign * (0.09 + swing), 0, sign * 0.07));
      shin?.local.setFromEuler(angles.set(0.48 - sign * (0.09 - 0.5 * swing), 0, 0));
      foot?.local.setFromEuler(angles.set(0.37 - sign * 0.02, 0, 0));
    }
    // На крупном плане при сгибе корпуса голова приближается к камере.
    // Убираем этот наезд и подъём в координатах камеры, сохраняя кадр Home.
    // Включаем компенсацию, когда от таза до головы уже 25–36% высоты кадра.
    const fraction = (torso * camera.projectionMatrix.elements[5]) / (-2 * this.head.z);
    const close = smooth((fraction - 0.25) / 0.11);
    if (close > 0) {
      for (const joint of rig.joints) joint.update();
      const moved = this.axis.copy(rig.head.position).applyMatrix4(this.screen);
      this.head.y = Math.min(this.head.y, moved.y);
      moved.lerp(this.head, close).applyMatrix4(this.screen.invert());
      rig.hips.offset.add(moved.sub(rig.head.position));
    }
  }
}
