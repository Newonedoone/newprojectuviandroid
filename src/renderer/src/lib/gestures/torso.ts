import { Matrix4, type Object3D, Quaternion, type SkinnedMesh, Vector3 } from 'three';
import { smooth } from './retarget';
import type { Humanoid, Joint, Rig } from './rig';

// Выпуклые горизонтальные сечения от бёдер до плеч. Размеры нормированы
// на расстояние таз — шея. В кадре не обращаемся к геометрии и GPU.
const PLANES = 16;
const ROWS = 31;
const LOW = -0.85;
const HIGH = 0.95;
const STEP = (HIGH - LOW) / (ROWS - 1);
// Скругляем начало отвода в полосе ±10% длины корпуса. На границе
// контакта скорость руки не меняет знак из-за резкого включения поправки.
const SOFT_EDGE = 0.1;
const normals = Array.from({ length: PLANES }, (_, i) => {
  const angle = (2 * Math.PI * i) / PLANES;
  return new Vector3(Math.cos(angle), 0, Math.sin(angle));
});
const bodyBones = new Set([
  'hips',
  'spine',
  'chest',
  'upperChest',
  'leftUpperLeg',
  'rightUpperLeg',
]);

function measure(
  rig: Rig,
  human: Humanoid,
  model: Object3D,
  size: number,
): Float32Array | undefined {
  const bones = new Map<Object3D, boolean>();
  for (const [name, bone] of Object.entries(human.rawHumanBones)) {
    if (bone) bones.set(bone.node, bodyBones.has(name));
  }
  // Дополнительные кости одежды и груди наследуют ближайшую кость humanoid.
  function onBody(node: Object3D | null): boolean {
    while (node && !bones.has(node)) node = node.parent;
    return !!node && !!bones.get(node);
  }
  const rows = new Float32Array(ROWS * PLANES);
  const local = rig.worldToRig();
  const matrix = new Matrix4();
  const point = new Vector3();
  model.traverseVisible((node) => {
    const mesh = node as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) return;
    const mask = mesh.skeleton.bones.map(onBody);
    if (!mask.includes(true)) return;
    matrix.multiplyMatrices(local, mesh.matrixWorld);
    for (let i = 0; i < skinIndex.count; i++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) {
        if (mask[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
      }
      if (sum < 0.55) continue;
      mesh
        .getVertexPosition(i, point)
        .applyMatrix4(matrix)
        .sub(rig.hips.position)
        .divideScalar(size);
      const { x, y, z } = point;
      // Отсекаем длинные аксессуары, которые могут быть привязаны к тазу.
      if (y < LOW || y > HIGH || x * x + z * z > 0.65 ** 2) continue;
      const row = Math.round((y - LOW) / STEP);
      for (let k = 0; k < PLANES; k++) {
        const index = row * PLANES + k;
        rows[index] = Math.max(rows[index], normals[k].dot(point));
      }
    }
  });
  // Между кольцами грубой сетки могут отсутствовать вершины. Восстанавливаем
  // промежутки линейно, сильно обрезанный сверху или снизу профиль отбрасываем.
  for (let k = 0; k < PLANES; k++) {
    let last = -1;
    for (let i = k; i < rows.length; i += PLANES) {
      if (!(rows[i] > 0)) continue;
      if (last < 0) {
        if (i > 6 * PLANES) return;
        for (let j = k; j < i; j += PLANES) rows[j] = rows[i];
      } else {
        for (let j = last + PLANES; j < i; j += PLANES) {
          rows[j] = rows[last] + ((rows[i] - rows[last]) * (j - last)) / (i - last);
        }
      }
      last = i;
    }
    if (last < (ROWS - 6) * PLANES) return;
    for (let j = last + PLANES; j < rows.length; j += PLANES) rows[j] = rows[last];
  }
  const profile = rows.slice();
  for (let i = PLANES; i < rows.length - PLANES; i++) {
    profile[i] = (rows[i - PLANES] + 2 * rows[i] + rows[i + PLANES]) / 4;
  }
  return profile;
}

export class Torso {
  private legs = new Vector3();
  private left?: Joint;
  private right?: Joint;
  private lower = new Quaternion();
  private upper = new Quaternion();
  private rest: Vector3;
  private v = new Vector3();

  static create(rig: Rig, human: Humanoid, model: Object3D): Torso | undefined {
    const chest = rig.get('upperChest') ?? rig.get('chest');
    const size = (rig.get('neck') ?? rig.head).position.y - rig.hips.position.y;
    if (!chest || !(size > 1e-4) || !(chest.position.y > rig.hips.position.y)) return;
    const rows = measure(rig, human, model, size);
    if (rows) return new Torso(rig, rig.hips, chest, size, rows);
    return;
  }

  private constructor(
    rig: Rig,
    private hips: Joint,
    private chest: Joint,
    readonly size: number,
    private rows: Float32Array,
  ) {
    this.left = rig.get('leftUpperLeg');
    this.right = rig.get('rightUpperLeg');
    this.rest = chest.position.clone().sub(hips.position);
  }

  update(): void {
    this.lower.copy(this.hips.world).invert();
    this.upper.copy(this.chest.world).invert();
    // В стойке с опорой стоп бёдра наклонены относительно таза. Под поясом
    // следуем их среднему наклону, чтобы не потерять край юбки при сгибе ног.
    if (this.left && this.right) {
      this.legs.set(0, 1, 0).applyQuaternion(this.left.world);
      this.v.set(0, 1, 0).applyQuaternion(this.right.world);
      this.legs.add(this.v).multiplyScalar(0.5).applyQuaternion(this.lower).setY(0);
    }
  }

  // Высота плавно переводит точку из системы таза в систему груди.
  local(p: Vector3, out: Vector3): Vector3 {
    out.subVectors(p, this.hips.position).applyQuaternion(this.lower);
    if (out.y < 0) out.addScaledVector(this.legs, Math.max(0, -out.y - this.size * 0.09));
    const mix = smooth(out.y / this.rest.y);
    this.v.subVectors(p, this.chest.position).applyQuaternion(this.upper).add(this.rest);
    return out.lerp(this.v, mix).divideScalar(this.size);
  }

  worldDirection(local: Vector3, height: number, out: Vector3): Vector3 {
    const mix = smooth((height * this.size) / this.rest.y);
    out.copy(local);
    this.v.copy(out).applyQuaternion(this.chest.world);
    return out.applyQuaternion(this.hips.world).lerp(this.v, mix).normalize();
  }

  // Оценка отвода до ближайшей грани сечения. На скользящем контакте
  // ограничиваем поправку удвоенной глубиной, чтобы не делить на малый косинус.
  push(p: Vector3, radius: number, direction: Vector3): number {
    if (p.y <= LOW || p.y >= HIGH) return 0;
    const t = (p.y - LOW) / STEP;
    const row = Math.min(ROWS - 2, Math.floor(t));
    let distance = Infinity;
    for (let k = 0; k < PLANES; k++) {
      const i = row * PLANES + k;
      const edge = this.rows[i] + (this.rows[i + PLANES] - this.rows[i]) * (t - row);
      const gap = edge + 0.008 + radius - normals[k].dot(p);
      if (gap <= -SOFT_EDGE) return 0;
      const depth = gap < SOFT_EDGE ? (gap + SOFT_EDGE) ** 2 / (4 * SOFT_EDGE) : gap;
      const along = Math.max(0.5, normals[k].dot(direction));
      distance = Math.min(distance, depth / along);
    }
    return distance * smooth(Math.min(HIGH - p.y, p.y - LOW) / 0.12);
  }
}
