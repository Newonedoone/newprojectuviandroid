import { Box3, MathUtils, Matrix4, type Object3D, type SkinnedMesh, Vector3 } from 'three';
import { STEP_PITCH } from './leg-motion';
import type { Humanoid, Rig } from './rig';
import type { Leg } from './stance';

interface Probe {
  v: Vector3;
  weight: number;
}

export interface FootSupport {
  point?: Vector3;
  limitPitch: (pitch: number, lift: number) => number;
}

// Острие может быть на соседней со стопой ветке голени. Отсутствия пальцев
// недостаточно. Проверяем всю нижнюю полосу, включая слабо привязанные точки.
function tip(size: number, probes: Probe[]): Vector3 | undefined {
  if (probes.length < 6) return;
  const low = probes.reduce((y, p) => Math.min(y, p.v.y), Infinity);
  if (low > -0.16 * size || low < -0.37 * size) return;
  const bottom = new Box3();
  for (const { v, weight } of probes) {
    if (v.y > low + 0.015 * size) continue;
    if (!(weight >= 0.9 && Math.hypot(v.x, v.z) <= 0.06 * size)) return;
    if (v.y <= low + 0.0005 * size) bottom.expandByPoint(v);
  }
  if (!bottom.isEmpty()) return bottom.getCenter(new Vector3()).setY(low);
  return;
}

// Для каждого угла заранее находим минимальный подъём лодыжки,
// при котором носок не задевает пол. В кадре сетку уже не обходим.
function pitchLimit(
  leg: Leg,
  samples: Vector3[],
  toe: number,
  maxPitch: number,
): FootSupport['limitPitch'] {
  const box = new Box3().setFromPoints(samples);
  const band = (box.max.z - box.min.z) * Math.tan(maxPitch) + 0.005 * leg.size;
  const sole = samples.filter((v) => v.y <= box.min.y + band);
  box.setFromPoints(sole);
  const span = box.max.z - box.min.z;
  const low = box.min.y;
  // Если измерить подошву не удалось, ограничиваем угол по длине носка.
  if (sole.length < 6 || span < 0.09 * leg.size || span > 0.58 * leg.size || low >= 0)
    return (pitch, lift) => Math.min(pitch, (0.45 * lift) / toe);

  const count = 80;
  const step = maxPitch / count;
  const height = new Float64Array(count + 1);
  for (let i = 1; i <= count; i++) {
    const sn = Math.sin(i * step);
    const cs = Math.cos(i * step);
    let required = height[i - 1];
    for (const v of sole) required = Math.max(required, low + v.z * sn - v.y * cs);
    height[i] = required;
  }

  return (pitch, lift) => {
    // Запас под деформацию обуви.
    const available = lift - Math.min(0.002, 0.55 * lift);
    if (available >= height[count]) return pitch;
    let a = 0;
    let b = count;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (height[m] <= available) a = m;
      else b = m;
    }
    const t = (available - height[a]) / (height[b] - height[a]);
    return Math.min(pitch, (a + t) * step);
  };
}

class Foot {
  readonly samples: Vector3[] = [];
  readonly probes: Probe[] = [];
  readonly box = new Box3();

  constructor(readonly leg: Leg) {}

  add(p: Vector3, weight: number, shin: boolean): void {
    const { anchor, size } = this.leg;
    const { x, y, z } = p.sub(anchor);
    if (
      !(
        y <= size * 0.03 &&
        y >= -size * 0.38 &&
        Math.abs(x) <= size * 0.25 &&
        z >= -0.26 * size &&
        z <= 0.5 * size
      )
    )
      return;
    if (shin) this.probes.push({ v: p.clone(), weight });
    else this.samples.push(p.clone());
  }

  measure(floor: number, size: number, maxPitch: number): FootSupport {
    const { leg, samples, probes, box } = this;
    const point = leg.toe === undefined && !samples.length ? tip(leg.size, probes) : undefined;
    const toe = MathUtils.clamp(leg.toe ?? 0.135 * size, 0.08 * size, 0.21 * size);
    // Для кадрирования нужны также пятка и края обуви выше подошвы.
    box.setFromPoints(samples);
    if (point) for (const p of probes) box.expandByPoint(p.v);
    if (box.isEmpty()) {
      box.min.set(
        -0.06 * size,
        -MathUtils.clamp(leg.anchor.y - floor, 0, 0.19 * size),
        -0.08 * size,
      );
      box.max.set(0.06 * size, 0, toe + 0.06 * size);
    }
    box.expandByPoint(new Vector3()).translate(leg.anchor);
    return { point, limitPitch: pitchLimit(leg, samples, toe, maxPitch) };
  }
}

// Для нейтральной сетки преобразование в риг одинаково для всех вершин
// кости. На густых волосах пересчёт матриц для каждой вершины дороже
// всего остального измерения. При активных морфах используем штатный путь.
function vertexReader(mesh: SkinnedMesh, mat: Matrix4): (index: number, out: Vector3) => void {
  if (mesh.morphTargetInfluences?.some((w) => w !== 0))
    return (i, out) => mesh.getVertexPosition(i, out).applyMatrix4(mat);

  const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const transforms: Matrix4[] = [];
  const v = new Vector3();
  return (i, out) => {
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      if (!w) continue;
      const b = skinIndex.getComponent(i, k);
      const transform = (transforms[b] ??= mat
        .clone()
        .multiply(mesh.bindMatrixInverse)
        .multiply(bones[b].matrixWorld)
        .multiply(boneInverses[b])
        .multiply(mesh.bindMatrix));
      out.addScaledVector(v.fromBufferAttribute(position, i).applyMatrix4(transform), w);
    }
  };
}

// Один проход в нейтральной позе. Привязка дополнительных костей обуви,
// волос и аксессуаров определяется ближайшей костью humanoid.
export function measureSupport(
  rig: Rig,
  human: Humanoid,
  model: Object3D,
  legs: readonly Leg[],
  maxPitch = STEP_PITCH,
): {
  size: number;
  supports: FootSupport[];
  bounds: Box3[];
} {
  const feet = legs.map((leg) => new Foot(leg));
  const size = (legs[0].size + legs[1].size) / 2;
  const head = new Box3();
  const mapping = new Map<Object3D, number>();
  for (const [name, bone] of Object.entries(human.rawHumanBones)) {
    if (!bone) continue;
    const side = name.startsWith('left') ? 0 : 1;
    let group = -1;
    if (name.endsWith('Foot') || name.endsWith('Toes')) group = side;
    if (name.endsWith('LowerLeg')) group = side + 2;
    if (name === 'head') group = 4;
    mapping.set(bone.node, group);
  }
  function groupOf(node: Object3D | null): number {
    while (node && !mapping.has(node)) node = node.parent;
    return node ? mapping.get(node)! : -1;
  }
  const local = rig.worldToRig();
  const mat = new Matrix4();
  const p = new Vector3();
  const weights = new Float64Array(5);
  model.traverseVisible((node) => {
    const mesh = node as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) return;
    const mask = mesh.skeleton.bones.map(groupOf);
    if (!mask.some((g) => g >= 0)) return;
    mat.multiplyMatrices(local, mesh.matrixWorld);
    const read = vertexReader(mesh, mat);
    // У нескольких материалов может быть общий буфер с разными индексами.
    const index = mesh.geometry.index;
    const used = index && new Uint8Array(skinIndex.count);
    for (let i = 0; i < (index?.count ?? skinIndex.count); i++) {
      const j = index ? index.getX(i) : i;
      if (used?.[j]) continue;
      if (used) used[j] = 1;
      const bone = skinIndex.getX(j);
      const fixed = skinWeight.getX(j) === 1;
      let group = mask[bone];
      let weight = 1;
      if (!fixed) {
        weights.fill(0);
        for (let k = 0; k < 4; k++) {
          const g = mask[skinIndex.getComponent(j, k)];
          if (g >= 0) weights[g] += skinWeight.getComponent(j, k);
        }
        group = 0;
        for (let k = 1; k < weights.length; k++) if (weights[k] > weights[group]) group = k;
        weight = weights[group];
      }
      if (group < 0 || !(weight >= 0.5)) continue;
      read(j, p);
      if (group === 4) {
        if (p.y >= rig.head.position.y - size * 0.1) head.expandByPoint(p);
      } else feet[group % 2].add(p, weight, group >= 2);
    }
  });

  if (head.isEmpty()) {
    head.setFromCenterAndSize(
      rig.head.position,
      new Vector3(0.32, 0.48, 0.36).multiplyScalar(size),
    );
  }
  let floor = Infinity;
  for (const foot of feet)
    for (const v of foot.samples) floor = Math.min(floor, foot.leg.anchor.y + v.y);
  if (!Number.isFinite(floor)) floor = Math.min(legs[0].anchor.y, legs[1].anchor.y) - 0.135 * size;
  const supports = feet.map((foot) => foot.measure(floor, size, maxPitch));
  return { size, supports, bounds: [head, ...feet.map((foot) => foot.box)] };
}
