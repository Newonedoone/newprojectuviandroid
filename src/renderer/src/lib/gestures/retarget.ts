// В Uvi перенос вращений адаптирован для нормализованного рига VRM.
// Здесь обрабатываем только движения от речи, без жестов по команде.
import { MathUtils, Quaternion, Vector3 } from 'three';
import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import { DEG, front, up, type Joint, type Rig } from './rig';

const parents = [
  -1, 0, 1, 2, 3, 4, 5, 6, 7, 5, 9, 10, 11, 12, 13, 14, 12, 16, 17, 12, 19, 20, 21, 12, 23, 24, 25,
  12, 27, 28, 29, 5, 31, 32, 33, 34, 35, 36, 34, 38, 39, 34, 41, 42, 43, 34, 45, 46, 47, 34, 49, 50,
  51, 0, 53, 54, 55, 0, 57, 58, 59,
];

export const stride = 427;
export function smooth(t: number): number {
  const x = MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

// Кратчайший поворот, инвариантный к выбору знака кватерниона.
export function logRotation(q: Quaternion, v: Vector3): Vector3 {
  const n = v.set(q.x, q.y, q.z).length();
  if (n > 0) v.multiplyScalar(((q.w < 0 ? -2 : 2) * Math.atan2(n, Math.abs(q.w))) / n);
  return v;
}

export function expRotation(v: Vector3, q: Quaternion): Quaternion {
  const a = v.length();
  const k = a ? Math.sin(a / 2) / a : 0.5;
  return q.set(v.x * k, v.y * k, v.z * k, Math.cos(a / 2));
}

type Side = 'left' | 'right';
interface Arm {
  sign: number;
  clearance: number;
  swing: Quaternion;
  elevation: number;
  scale: number;
}

interface Binding {
  joint: Joint;
  bone: number;
  parent?: Binding;
  align: Quaternion;
  world: Quaternion;
  arm?: Arm;
}

function straighten(direction: Vector3, target: Vector3, min: number, max = 180): Quaternion {
  const q = new Quaternion().setFromUnitVectors(direction.normalize(), target);
  const a = q.angleTo(new Quaternion()) / DEG;
  return a > min && a <= max ? q : q.identity();
}

export class Retarget {
  readonly bindings: Binding[] = [];
  private world = parents.map(() => new Quaternion());
  private v = new Vector3();
  private tmp = new Quaternion();
  private heading = new Quaternion();

  constructor(private rig: Rig) {
    const split = !!rig.get('upperChest') && !!rig.get('chest');
    this.add('spine', split ? 1 : 2);
    this.add('chest', split ? 3 : 5);
    this.add('upperChest', 5);
    this.add('neck', 6);
    this.add('head', 8);
    const bottom = Math.min(
      rig.get('leftFoot')?.position.y ?? Infinity,
      rig.get('rightFoot')?.position.y ?? Infinity,
    );
    const span = Number.isFinite(bottom)
      ? Math.max(0.8, (rig.get('neck') ?? rig.head).position.y - bottom)
      : 1.35;
    this.arm('left', 9, 1, span);
    this.arm('right', 31, -1, span);
  }

  private add(name: VRMHumanBoneName, bone: number, align = new Quaternion(), arm?: Arm): void {
    const joint = this.rig.get(name);
    if (!joint) return;
    let parent: Binding | undefined;
    for (let p = joint.parent; p && !parent; p = p.parent) {
      parent = this.bindings.find((b) => b.joint === p);
    }
    this.bindings.push({ joint, bone, align, parent, arm, world: new Quaternion() });
  }

  private arm(side: Side, start: number, sign: number, span: number): void {
    const pos = (name: string): Vector3 | undefined =>
      this.rig.get((side + name) as VRMHumanBoneName)?.position;
    const sh = pos('Shoulder'),
      a = pos('UpperArm'),
      b = pos('LowerArm'),
      h = pos('Hand');
    if (!a || !b || !h || a.distanceTo(b) < 1e-5 || b.distanceTo(h) < 1e-5) return;
    const clavicle = sh ? a.clone().sub(sh) : new Vector3();
    const length = clavicle.length();
    const arm: Arm = {
      sign,
      clearance: MathUtils.clamp(
        (0.118 - Math.abs(a.x - this.rig.hips.position.x) / span) * 3.8,
        2 * DEG,
        8.5 * DEG,
      ),
      swing: new Quaternion(),
      elevation: length > 1e-4 ? Math.asin(clavicle.y / length) : 0,
      scale: Math.min(1, 0.085 / Math.max(length, 0.04)),
    };
    // Из A-позы в T-позу. Доворот плоскости ладони начинается с предплечья.
    const axis = new Vector3(sign, 0, 0);
    const upper = straighten(b.clone().sub(a), axis, 4);
    const fore = h.clone().sub(b).applyQuaternion(upper);
    const lower = straighten(fore.clone(), axis, 4).multiply(upper);
    const index = pos('IndexProximal'),
      little = pos('LittleProximal');
    const roll = index && little ? index.clone().sub(little).applyQuaternion(lower) : fore.clone();
    roll.x = 0;
    if (roll.length() > (index && little ? 0.001 : 0.08 * fore.length()))
      lower.premultiply(straighten(roll, front, 1.5, 30));
    this.add(`${side}Shoulder`, start, undefined, length > 1e-4 ? arm : undefined);
    this.add(`${side}UpperArm`, start + 1, upper, arm);
    this.add(`${side}LowerArm`, start + 2, lower, arm);
    this.add(`${side}Hand`, start + 3, lower, arm);
    const t0 = pos('ThumbMetacarpal'),
      t1 = pos('ThumbProximal');
    const thumb =
      t0 && t1
        ? straighten(t1.clone().sub(t0).applyQuaternion(lower), axis, 8).multiply(lower)
        : lower;
    this.add(`${side}ThumbMetacarpal`, start + 4, thumb, arm);
    this.add(`${side}ThumbProximal`, start + 5, thumb, arm);
    this.add(`${side}ThumbDistal`, start + 6, thumb, arm);
    let first = start + 7;
    for (const finger of ['Index', 'Middle', 'Ring', 'Little'] as const) {
      this.add(`${side}${finger}Proximal`, first, lower, arm);
      this.add(`${side}${finger}Intermediate`, first + 1, lower, arm);
      this.add(`${side}${finger}Distal`, first + 2, lower, arm);
      first += 4;
    }
  }

  // WXYZ → XYZW. Сопряжение поворотом на π вокруг X и смена знаков Y и Z
  // взаимно компенсируются. Разворот самого VRM учитывается только в Rig.
  rotations(data: Float32Array, offset: number, output: Quaternion[]): void {
    for (let i = 0; i < parents.length; i++) {
      const j = offset + 183 + 4 * i;
      const q = this.world[i].set(data[j + 1], data[j + 2], data[j + 3], data[j]).normalize();
      if (i) q.premultiply(this.world[parents[i]]);
    }
    const v = this.v.copy(front).applyQuaternion(this.world[0]);
    this.heading.setFromAxisAngle(up, -Math.atan2(v.x, v.z));
    for (let i = 0; i < this.bindings.length; i++) {
      const { world, bone, parent, align, arm } = this.bindings[i];
      world.multiplyQuaternions(this.heading, this.world[bone]);
      if (arm) {
        const { sign, swing, scale, elevation } = arm;
        if ((bone === 9 || bone === 31) && parent) {
          logRotation(this.tmp.copy(parent.world).invert().multiply(world), v);
          const z = sign * v.z;
          v.z =
            sign *
            (z >= 0
              ? z * scale
              : elevation <= DEG
                ? Math.max(z * 0.15, -1.5 * DEG)
                : Math.max(z * scale, -Math.min(elevation * 0.65, 10 * DEG)));
          v.x *= 0.35 * scale;
          v.y *= scale;
          world.multiplyQuaternions(parent.world, expRotation(v, this.tmp));
        } else {
          // Одно отведение для всей ветви от плеча до кончиков пальцев.
          if (bone === 10 || bone === 32) {
            v.set(sign, 0, 0).applyQuaternion(world);
            const hang = smooth(
              MathUtils.clamp((-v.y - 0.76) / 0.2, 0, 1) *
                MathUtils.clamp((sign * v.x + 0.05) / 0.2, 0, 1),
            );
            swing.setFromAxisAngle(front, sign * arm.clearance * hang);
          }
          world.premultiply(swing);
        }
      }
      world.multiply(align);
      if (parent) output[i].copy(parent.world).invert().multiply(world);
      else output[i].copy(world);
    }
  }
}
