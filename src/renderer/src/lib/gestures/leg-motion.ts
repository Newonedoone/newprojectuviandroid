import { MathUtils, Quaternion, Vector3 } from 'three';
import { smooth, stride } from './retarget';

// Выбор опорной ноги, длительность шага и плавное приземление.
// Единицы — метры, секунды и радианы. Частота поз OpenANI-1 — 30 Гц.
const Y = {
  stride: 2.4,
  lift: 1.2 * 1.125,
  swing: 1.12,
  stretch: 1.58 * 1.08,
  pitchDegrees: 8,
};
// Как в P, до десяти кадров перед отрывом на разгрузку колена.
export const STEP_LOOKAHEAD = 10;
export const STEP_PITCH = (Y.pitchDegrees * Math.PI) / 180;
const dt = 1 / 30;
const returnAfter = Math.floor(4.5 / dt) + 1;
const { clamp } = MathUtils;

export interface LegPose {
  mid: Vector3;
  span: Vector3;
  roll: number;
  load: number;
  heel: number;
}

// 61 смещение и 61 вращение WXYZ. Восстанавливаем обе цепочки от таза.
// Общий перенос корня не влияет на позу относительно опоры.
export function readLegPose(data: Float32Array, index: number): LegPose {
  const offset = index * stride;
  const vec = (j: number): Vector3 => new Vector3().fromArray(data, offset + j * 3);
  const quat = (j: number): Quaternion => {
    const k = offset + 183 + j * 4;
    return new Quaternion(data[k + 1], data[k + 2], data[k + 3], data[k]).normalize();
  };
  const root = quat(0);
  function leg(j: number): { ankle: Vector3; pitch: number; knee: number } {
    const q = root.clone();
    const ankle = vec(j).applyQuaternion(q);
    const thigh = vec(j + 1).applyQuaternion(q.multiply(quat(j)));
    const shin = vec(j + 2).applyQuaternion(q.multiply(quat(j + 1)));
    ankle.add(thigh).add(shin);
    const toe = vec(j + 3).normalize();
    const pitch =
      Math.asin(clamp(toe.y, -1, 1)) -
      Math.asin(clamp(toe.applyQuaternion(q.multiply(quat(j + 2))).y, -1, 1));
    return { ankle, pitch, knee: thigh.angleTo(shin) };
  }
  const l = leg(53);
  const r = leg(57);
  const pitch = l.pitch - r.pitch;
  const knee = l.knee - r.knee;
  const mid = l.ankle.clone().add(r.ankle).multiplyScalar(-0.5);
  const span = l.ankle.sub(r.ankle);
  return {
    mid,
    span,
    roll: 2 * (root.x * root.y + root.w * root.z),
    load: span.y + 0.052 * pitch + 0.014 * knee,
    heel: span.y * 3.1 + 0.24 * pitch + 0.1 * knee,
  };
}

interface Step {
  foot: number;
  from: Vector3;
  target: Vector3;
  startSpan?: Vector3;
  // Отрицательные кадры — подготовка. Нулевой — первый кадр в воздухе.
  frame: number;
  duration: number;
  height: number;
  returning: boolean;
}

// Интеграл smoothstep. По 38% времени на разгон и торможение.
function transfer(t: number): number {
  const a = 0.38;
  const x = Math.min(t, 1 - t);
  const u = x / a;
  const position = (x < a ? a * u ** 3 * (1 - 0.5 * u) : x - a / 2) / (1 - a);
  return t <= 0.5 ? position : 1 - position;
}

function ease(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * t * (10 + t * (6 * t - 15));
}

// Носок опускается только в полёте, максимум
// чуть раньше середины шага. К касанию стопа уже выровнена.
function swingPitch(t: number): number {
  if (t <= 0 || t >= 1) return 0;
  const phase = t + 0.028 * Math.sin(Math.PI * t);
  const arc = Math.sin(Math.PI * phase) ** 2.5;
  return STEP_PITCH * (1 - (1 - arc) ** 1.65);
}

// Поперёк к опорной ноге шаг не удлиняем. Прибавка уходит в глубину,
// с ограничением для почти чисто бокового движения.
function extend(v: Vector3, foot: number): void {
  const { x, z } = v;
  if ((foot === 0 ? x : -x) < 0) {
    const length = Math.hypot(x, z) * 1.25;
    v.z = Math.sign(z) * Math.min(Math.sqrt(length ** 2 - x ** 2), Math.abs(z) * 1.8);
  } else {
    v.x *= 1.25;
    v.z *= 1.25;
  }
}

class Footsteps {
  private history: Vector3[] = [];
  private planted = [new Vector3(), new Vector3()];
  private step?: Step;
  private cooldown = 0;
  private quiet = 0;
  private landed = 24;
  private preparation = 0;

  constructor(
    private scale: number,
    private inwardLimit: number,
  ) {}

  get releaseExtra(): number {
    const s = this.step;
    return s ? clamp(0.5 * s.duration - s.frame * dt, 0, 0.24) : 0;
  }

  interrupt(): void {
    this.history.length = 0;
    this.quiet = 0;
    if (!this.step) return;
    // До отрыва отменяем шаг. В воздухе сохраняем выбранную цель,
    // не уточняя её по позам другой реплики.
    if (this.step.frame <= 0) this.step = undefined;
    else this.step.startSpan = undefined;
  }

  private begin(
    foot: number,
    target: Vector3,
    ahead: number,
    pose?: LegPose,
    startSpan?: Vector3,
  ): void {
    const from = this.planted[foot].clone();
    const length = from.distanceTo(target) / this.scale;
    if (pose && length < 0.012) return;
    this.step = {
      foot,
      from,
      target,
      startSpan,
      frame: -ahead,
      duration: (0.39 + length * 3.1) * Y.stretch,
      height:
        clamp(0.006 + length * 0.15 + Math.abs(pose?.span.y ?? 0) * 0.17, 0.009, 0.025) *
        this.scale,
      returning: !pose,
    };
  }

  private detect(pose: LegPose, prev: Vector3, ahead: number, step?: Step): void {
    const { span, load } = pose;
    const x = span.x - prev.x;
    const z = span.z - prev.z;
    const spread = Math.hypot(span.x, span.z) - Math.hypot(prev.x, prev.z);
    if (!step && (Math.abs(spread) < 0.036 || Math.hypot(x, z) < 0.042 || Math.abs(load) < 0.011))
      return;
    const foot = step?.foot ?? (load > 0 ? 0 : 1);
    const sign = foot === 0 ? 1 : -1;
    const k = sign * 0.33 * this.scale;
    const target = (step?.from ?? this.planted[foot]).clone();
    target.x = clamp(
      target.x + k * (0.78 * spread + 0.22 * x),
      -0.032 * this.scale,
      0.032 * this.scale,
    );
    target.z = clamp(target.z + k * z, -0.047 * this.scale, 0.047 * this.scale);
    // Учитываем только сдвиг опорной ноги внутрь. Если она шагнула наружу,
    // оставляем ей место для возврата в исходную стойку в любом порядке.
    const used = Math.max(0, sign * this.planted[1 - foot].x);
    const remaining = Math.max(0, this.inwardLimit - used);
    if (sign * target.x < -remaining) target.x = -sign * remaining;
    if (target.length() < 0.012 * this.scale) target.set(0, 0, 0);
    if (step) {
      step.target.lerp(target, 0.55);
      if (step.target.length() < 0.014 * this.scale) step.target.set(0, 0, 0);
    } else this.begin(foot, target, ahead, pose, prev);
  }

  private plan(pose: LegPose, future: readonly LegPose[]): void {
    const s = this.step;
    if (s) {
      // Цель уточняем в исходном окне детектора, отсчитывая от сигнала сети.
      if (s.startSpan && s.frame > 0 && s.frame * dt <= (0.34 * s.duration) / Y.stretch) {
        this.detect(pose, s.startSpan, 0, s);
      }
      return;
    }

    // Окно 7–12 поз. Будущие отсчёты только просматриваем, история
    // и положение таза продвигаются строго по часам звучащего сегмента.
    const count = this.history.length;
    for (let k = Math.max(0, 7 - count, this.cooldown); k <= future.length; k++) {
      const first = Math.max(0, count + k - 12);
      const prev = first < count ? this.history[first] : future[first - count].span;
      this.detect(k ? future[k - 1] : pose, prev, k);
      if (this.step) return;
    }
  }

  advance(
    pose: LegPose | undefined,
    idle: boolean,
    state: LegState,
    future: readonly LegPose[],
  ): number {
    this.cooldown = Math.max(0, this.cooldown - 1);
    this.quiet = !pose && idle ? this.quiet + 1 : 0;
    if (this.step?.returning && this.step.frame <= 0 && !this.quiet) this.interrupt();
    if (pose) {
      this.history.push(pose.span);
      if (this.history.length > 12) this.history.shift();
    } else this.history.length = 0;

    this.landed = Math.min(24, this.landed + 1);
    const tail = this.landed;
    state.soften = 1 - ease((tail - 7) / 17);
    state.absorb = tail <= 3 ? ease((tail + 5) / 8) : 1 - ease((tail - 3) / 12);
    state.pitch = 0;

    if (pose) this.plan(pose, future);
    else if (this.quiet && !this.step) {
      const wait = Math.max(returnAfter - this.quiet, this.cooldown);
      if (wait <= STEP_LOOKAHEAD) {
        const foot = this.planted.findIndex((v) => v.lengthSq() > 1e-8);
        if (foot >= 0) this.begin(foot, new Vector3(), wait);
      }
    }
    const s = this.step;
    // При позднем блоке смягчение продолжается в полёте без задержки шага.
    // При отмене плавно отпускаем колено, обе стопы остаются на опоре.
    const ramp = STEP_LOOKAHEAD + 1;
    this.preparation = clamp(this.preparation + (s ? 1 : -1), 0, ramp);
    state.soften = Math.max(state.soften, ease(this.preparation / ramp));
    if (!s) return 0;
    const frame = s.frame++;
    if (frame < 0) return 0;

    state.foot = s.foot;
    const t = Math.min(1, ((frame + 1) * dt) / s.duration);
    const arc = t === 1 ? 0 : Math.sin(t * Math.PI) ** 3;
    const foot = this.planted[s.foot].lerpVectors(s.from, s.target, transfer(t));
    const goal = state.feet[s.foot].copy(foot).multiplyScalar(Y.stride);
    extend(goal, s.foot);
    goal.y = s.height * Y.lift * arc ** 0.84;
    const frames = Math.ceil(s.duration / dt);
    state.pitch = swingPitch((frame + 1) / frames);
    state.absorb = ease((frame + 1 - frames + 5) / 8);
    if (t === 1) {
      this.step = undefined;
      this.cooldown = 22;
      this.landed = 0;
    }
    return (s.foot === 0 ? -1 : 1) * arc;
  }
}

// На экран идут только эти величины. Промежуточный кадр не двигает детектор.
export class LegState {
  readonly feet = [new Vector3(), new Vector3()];
  readonly shift = new Vector3();
  foot = 0;
  pitch = 0;
  soften = 0;
  absorb = 0;
  bank = 0;
  engage = 0;

  copy(source: LegState): void {
    for (let i = 0; i < 2; i++) this.feet[i].copy(source.feet[i]);
    this.shift.copy(source.shift);
    this.foot = source.foot;
    this.pitch = source.pitch;
    this.soften = source.soften;
    this.absorb = source.absorb;
    this.bank = source.bank;
    this.engage = source.engage;
  }

  between(a: LegState, b: LegState, t: number): void {
    for (let i = 0; i < 2; i++) this.feet[i].lerpVectors(a.feet[i], b.feet[i], t);
    this.shift.lerpVectors(a.shift, b.shift, t);
    this.foot = b.foot;
    this.soften = MathUtils.lerp(a.soften, b.soften, t);
    this.absorb = MathUtils.lerp(a.absorb, b.absorb, t);
    this.pitch = MathUtils.lerp(a.pitch, b.pitch, t);
    this.bank = MathUtils.lerp(a.bank, b.bank, t);
    this.engage = MathUtils.lerp(a.engage, b.engage, t);
  }
}

export class LegMotion extends LegState {
  private steps: Footsteps;
  private first?: Vector3;
  private age = 0;
  private drive = new Vector3();
  private tilt = 0;
  private heel = 0;
  private roll = 0;
  private goal = new Vector3();
  private velocity = new Vector3();
  private bankSpeed = 0;
  private release = new LegState();
  private elapsed = 0;
  private duration?: number;

  constructor(
    private scale: number,
    maxNarrowing: number,
  ) {
    super();
    // Смещения детектора умножаются на stride при выдаче позы. Функция
    // extend удлиняет только шаги наружу и продольную часть шага внутрь.
    this.steps = new Footsteps(scale, maxNarrowing / Y.stride);
  }

  interrupt(): void {
    this.steps.interrupt();
    this.first = undefined;
    this.age = 0;
  }

  // Ровно один отсчёт 30 Гц, включая затухание при Stop или потере данных.
  advance(pose: LegPose | undefined, idle: boolean, future: readonly LegPose[]): void {
    const balance = this.steps.advance(pose, idle, this, future);
    const goal = this.goal.set(0, 0, 0);
    let tilt = 0;
    let heel = 0;
    if (pose) {
      const first = (this.first ??= pose.mid);
      const onset = smooth(this.age / 0.35);
      const x = pose.mid.x - first.x * 0.6;
      const z = pose.mid.z - first.z * 0.72;
      goal
        .set(
          0.053 * Math.tanh((x * 0.34) / 0.053),
          -0.035 * Math.tanh((Math.max(0, 0.897 - pose.mid.y) * 0.31) / 0.035),
          0.036 * Math.tanh((z * 0.29) / 0.036),
        )
        .multiplyScalar(this.scale * onset);
      tilt = 0.068 * Math.tanh((0.32 * pose.roll) / 0.068) * onset;
      heel =
        Math.sign(pose.heel) *
        0.208 *
        Math.tanh(Math.max(0, Math.abs(pose.heel) - 0.028) / 0.208) *
        onset;
      this.age += dt;
    } else {
      this.first = undefined;
      this.age = 0;
    }
    const alpha = 1 - Math.exp(-dt / (pose ? 0.098 : 0.165));
    this.heel += (heel - this.heel) * (1 - Math.exp(-dt / 0.088));
    this.roll += (this.heel - this.roll) * (1 - Math.exp(-dt / 0.085));
    if (!pose && Math.abs(this.roll) < 0.0001) this.roll = 0;
    goal.x += this.scale * (0.029 * balance - 0.09 * this.roll);
    goal.y -= this.scale * (0.005 * smooth(this.age / 0.35) + 0.004 * Math.abs(balance));
    this.drive.lerp(goal, alpha);
    this.tilt += (tilt - this.tilt) * alpha;
    if (!pose) {
      if (this.drive.lengthSq() < 1e-12) this.drive.set(0, 0, 0);
      if (Math.abs(this.tilt) < 1e-6) this.tilt = 0;
      this.fade();
      return;
    }
    this.duration = undefined;
    goal.copy(this.drive);
    goal.x *= Y.swing;
    goal.z *= 1.08;
    const k = 1 - Math.exp(-dt / 0.062);
    this.engage += k * (smooth(this.age / 0.33) - this.engage);
    this.velocity.subVectors(goal, this.shift).multiplyScalar(k / dt);
    this.bankSpeed = (k * (this.tilt - this.bank)) / dt;
    this.shift.lerp(goal, k);
    this.bank += k * (this.tilt - this.bank);
  }

  // Уходим с текущей скоростью. Если нога ещё поднимается, даём тазу до
  // 240 мс дополнительно. Время приземления от прерывания не зависит.
  private fade(): void {
    if (this.duration === undefined) {
      this.release.copy(this);
      this.elapsed = 0;
      this.duration = 0.76 + this.steps.releaseExtra;
    }
    if (this.elapsed >= this.duration) return;
    this.elapsed += dt;
    const r = this.release;
    const x = Math.min(1, this.elapsed / this.duration);
    const w = (1 - x) ** 4 * (1 + 4 * x + 10 * x * x);
    const carry = this.elapsed * (1 - x) ** 6;
    this.shift.copy(r.shift).multiplyScalar(w).addScaledVector(this.velocity, carry);
    this.bank = r.bank * w + carry * this.bankSpeed;
    this.engage = r.engage * w;
  }
}
