import { VRMExpressionMorphTargetBind, type VRM, type VRMExpression } from '@pixiv/three-vrm';
import { Mesh, Quaternion, Vector3, type Object3D } from 'three';

const vowels = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;
const opening = [1, 0.45, 0.55, 0.65, 0.85];
const aliases = [
  ['aa', 'a', 'ah', 'あ'],
  ['ih', 'i', 'い'],
  ['ou', 'u', 'uh', 'う'],
  ['ee', 'e', 'え'],
  ['oh', 'o', 'お'],
  ['jawopen', 'mouthopen', 'jaw_open', 'mouth_open'],
];

function channel(name: string): number {
  const lower = name.trim().toLowerCase();
  const suffix = lower.slice(lower.lastIndexOf('.') + 1);
  const plain = suffix.replace(/^(?:v_|viseme_|fcl_mth_|mouth_)/, '');
  return aliases.findIndex((group) => group.includes(suffix) || group.includes(plain));
}

// Некоторые экспортёры оставляют пресет без привязок или полностью нулевую цель.
function moves(mesh: Mesh, index: number): boolean {
  const geometry = mesh.geometry;
  const attr = geometry.morphAttributes.position?.[index];
  if (!attr || mesh.morphTargetInfluences?.[index] === undefined) return false;
  const base = geometry.morphTargetsRelative ? undefined : geometry.attributes.position;
  for (let i = 0; i < attr.count; i++) {
    const d =
      Math.abs(attr.getX(i) - (base?.getX(i) ?? 0)) +
      Math.abs(attr.getY(i) - (base?.getY(i) ?? 0)) +
      Math.abs(attr.getZ(i) - (base?.getZ(i) ?? 0));
    if (d > 1e-7) return true;
  }
  return false;
}

function usable(expression: VRMExpression): boolean {
  return (
    !expression.isBinary &&
    expression.overrideBlink === 'none' &&
    expression.overrideLookAt === 'none' &&
    expression.overrideMouth === 'none' &&
    expression.binds.some(
      (bind) =>
        bind instanceof VRMExpressionMorphTargetBind &&
        bind.weight > 0 &&
        bind.primitives.some((mesh) => moves(mesh, bind.index)),
    )
  );
}

interface NamedMorph {
  weights: number[];
  index: number;
  slot: number;
  base: number;
}

const axis = new Vector3(1, 0, 0);

export class MouthRig {
  private expressions: (VRMExpression | undefined)[] = [];
  private named: NamedMorph[] = [];
  private available = new Set<number>();
  private values = new Float32Array(6);
  private applied = false;
  private rest = new Quaternion();
  private delta = new Quaternion();
  private sign: number;
  readonly jaw?: Object3D;

  constructor(vrm: VRM) {
    const manager = vrm.expressionManager;
    // Сначала штатные пресеты с авторскими коэффициентами, затем пользовательские имена.
    for (const expression of manager?.expressions ?? []) {
      const slot = channel(expression.expressionName);
      if (slot < 0 || !usable(expression)) continue;
      if (!this.expressions[slot] || expression.expressionName === vowels[slot])
        this.expressions[slot] = expression;
      this.available.add(slot);
    }

    // У некоторых моделей форма есть только на сетке, без выражения VRM.
    if (!vowels.every((_, i) => this.available.has(i))) {
      vrm.scene.traverse((node) => {
        if (!(node instanceof Mesh) || !node.morphTargetDictionary) return;
        for (const [name, index] of Object.entries(node.morphTargetDictionary)) {
          const slot = channel(name);
          if (slot < 0 || this.expressions[slot] || !moves(node, index)) continue;
          this.named.push({ weights: node.morphTargetInfluences!, index, slot, base: 0 });
          this.available.add(slot);
        }
      });
    }
    // В VRM 0.x локальные оси X и Z развёрнуты относительно VRM 1.0.
    this.sign = vrm.meta.metaVersion === '0' ? -1 : 1;
    if (!this.available.has(5) && !vowels.every((_, i) => this.available.has(i))) {
      const raw = vrm.humanoid.getRawBoneNode('jaw');
      const jaw = vrm.humanoid.getNormalizedBoneNode('jaw');
      // В некоторых моделях на роль челюсти (jaw) ошибочно назначена кость чёлки.
      if (raw && jaw && !/hair|bangs?|fringe|髪/i.test(raw.name)) {
        this.jaw = jaw;
        this.rest.copy(jaw.quaternion);
      }
    }
  }

  get supported(): boolean {
    return this.available.size > 0 || !!this.jaw;
  }

  apply(weights: Float32Array): void {
    let missing = 0;
    for (let i = 0; i < 5; i++) {
      if (!this.available.has(i)) missing += weights[i] * opening[i];
      this.values[i] = weights[i];
    }
    // Только доля недостающих гласных. Сумма весов SpeechTrack не превосходит 1.
    this.values[5] = missing;
    for (let i = 0; i < this.expressions.length; i++) {
      const exp = this.expressions[i];
      if (exp) exp.weight = this.values[i];
    }
    this.jaw?.quaternion.multiplyQuaternions(
      this.rest,
      this.delta.setFromAxisAngle(axis, this.sign * 0.28 * missing),
    );
    this.applied = true;
  }

  // Менеджер VRM сначала обновляет мимику. Поверх неё накладываем только
  // именованные морфы без пресетов. Для общей цели берём больший из двух весов.
  applyNamed(): void {
    if (!this.applied) return;
    for (const m of this.named) {
      m.base = m.weights[m.index];
      m.weights[m.index] = Math.max(m.base, this.values[m.slot]);
    }
  }

  restoreNamed(): void {
    if (!this.applied) return;
    for (const m of this.named) m.weights[m.index] = m.base;
    this.applied = false;
  }

  reset(): void {
    this.restoreNamed();
    for (const exp of this.expressions) if (exp) exp.weight = 0;
    this.jaw?.quaternion.copy(this.rest);
  }
}
