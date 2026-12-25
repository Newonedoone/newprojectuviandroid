// В Uvi расчёт движения адаптирован для цели в начале координат.
// Историю модели храним отдельно от позы VRM.
// Один исходный кадр содержит 61 XYZ и 61 WXYZ. Единицы — метры и радианы.
import type { BodyStats } from './model';

export interface Steering {
  walk?: boolean;
  turn?: boolean;
}
const { fround: f, hypot, sin, cos, atan2, PI, abs, sign } = Math;
const rad = PI / 180,
  wrap = (v: number): number => atan2(sin(v), cos(v));
const unit = (a: number[]): number[] => {
  const n = hypot(...a);
  if (n < 1e-12) throw Error('Degenerate rotation');
  return a.map((x) => x / n);
};
const mulY = (angle: number, [w, x, y, z]: number[]): number[] => {
  const c = cos(angle / 2),
    a = sin(angle / 2);
  return [c * w - a * y, c * x + a * z, c * y + a * w, c * z - a * x];
};
const yawOf = ([w, x, y, z]: number[]): number =>
  atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
const root = (q: Float32Array): number[] => unit(Array.from(q.subarray(183, 187)));
function sixToQuat(v: Float32Array, i: number): number[] {
  const [a, d, g] = unit([v[i], v[i + 1], v[i + 2]]);
  const u = v[i + 3],
    r = v[i + 4],
    t = v[i + 5],
    dot = a * u + d * r + g * t;
  const [b, e, h] = unit([u - a * dot, r - d * dot, t - g * dot]);
  const c = d * h - g * e,
    k = g * b - a * h,
    m = a * e - d * b,
    trace = a + e + m;
  // Выбор наибольшей диагонали, как в Rotation.from_matrix.
  switch (Math.max(a, e, m, trace)) {
    case a:
      return unit([h - k, 1 + a - e - m, b + d, c + g]);
    case e:
      return unit([c - g, b + d, 1 - a + e - m, k + h]);
    case m:
      return unit([d - b, c + g, k + h, 1 - a - e + m]);
    default:
      return unit([1 + trace, h - k, c - g, d - b]);
  }
}

function encode(frames: Float32Array[]): Float32Array {
  const history = new Float32Array(4 * 370);
  let prev = frames[frames.length - 4];
  let heading = 0;
  for (let t = 0; t < 4; t++) {
    const pose = frames[frames.length - 4 + t],
      i = 370 * t;
    const yaw = yawOf(root(pose));
    if (t) {
      const dx = 30 * (pose[0] - prev[0]),
        dz = 30 * (pose[2] - prev[2]);
      history.set(
        [
          cos(heading) * dx - sin(heading) * dz,
          sin(heading) * dx + cos(heading) * dz,
          30 * wrap(yaw - heading),
        ],
        i,
      );
    }
    history[i + 3] = pose[1];
    for (let b = 0; b < 61; b++) {
      const n = 183 + b * 4;
      const [w, x, y, z] = b ? unit(Array.from(pose.subarray(n, n + 4))) : mulY(-yaw, root(pose));
      history.set(
        [
          1 - 2 * (y * y + z * z),
          2 * (x * y + w * z),
          2 * (x * z - w * y),
          2 * (x * y - w * z),
          1 - 2 * (x * x + z * z),
          2 * (y * z + w * x),
        ],
        i + 4 + 6 * b,
      );
    }
    prev = pose;
    heading = yaw;
  }
  history.copyWithin(0, 370, 373);
  return history;
}

export function state(
  s: BodyStats,
  shown: Float32Array[],
  steering: Steering,
  speaking: boolean,
): {
  x: number;
  z: number;
  yaw: number;
  history: Float32Array;
  anchor: number[];
  anchorPose: Float32Array;
  command: number[];
} {
  const rest = Float32Array.from(s.rest.flat());
  const leash = 0.03;
  let x = 0,
    z = 0,
    yaw = 0,
    start: Float32Array = rest;
  if (shown.length >= 4) {
    start = encode(shown);
    const k = f(speaking ? leash * 0.2 : Math.max(leash, 0.05));
    for (let i = 0; i < start.length; i++) start[i] += f(k * f(rest[i] - start[i]));
    const last = shown.at(-1)!;
    x = last[0];
    z = last[2];
    yaw = yawOf(root(last));
  }
  const history = start.map((v, i) => f(v - s.mean[i % 370]) / s.std[i % 370]);
  const anchor = [sin(yaw), 1 - cos(yaw), 3 * x, 3 * z];
  steering.walk = hypot(x, z) > (steering.walk ? 0.595 : 0.7);
  steering.turn = abs(wrap(-yaw)) > (steering.turn ? 15 : 25) * rad;
  const move = (v: number): number =>
    steering.walk ? 2 * f(Math.max(-0.5, Math.min(0.5, v / 2.4))) : 0;
  const command = [
    move(-x * cos(yaw) + z * sin(yaw)),
    move(-x * sin(yaw) - z * cos(yaw)),
    steering.turn ? 3 * f(Math.max(-0.227, Math.min(0.227, wrap(-yaw) / 2.4))) : 0,
    +steering.walk,
    +steering.turn,
  ];
  // features.decode для опорного кадра не интегрирует скорость и поворот.
  // Сохраняем точные признаки до стандартизации для стыка окон на экране.
  const anchorPose = decodePose(s.offsets.flat(), start, 3 * 370, yaw);
  anchorPose.set([x, start[3 * 370 + 3], z]);
  return { x, z, yaw, history, anchor, anchorPose, command };
}

function decodePose(
  offsets: number[],
  features: Float32Array,
  i: number,
  yaw: number,
): Float32Array {
  const pose = new Float32Array(427);
  pose.set(offsets);
  for (let j = 0; j < 61; j++) {
    const q = sixToQuat(features, i + 4 + 6 * j);
    pose.set(j ? q : mulY(yaw, q), 183 + 4 * j);
  }
  return pose;
}

export function decode(
  s: BodyStats,
  features: Float32Array,
  { x, z, yaw }: ReturnType<typeof state>,
): Float32Array[] {
  const offsets = s.offsets.flat();
  let spotX = x,
    spotZ = z,
    turn = 0;
  const frames: Float32Array[] = [];
  for (let i = 0; i < 12 * 370; i += 370) {
    const dx = features[i] / 30,
      dz = features[i + 1] / 30;
    const prevX = f(x),
      prevZ = f(z);
    x += dx * cos(yaw) + dz * sin(yaw);
    z += -dx * sin(yaw) + dz * cos(yaw);
    yaw += features[i + 2] / 30;
    const pose = decodePose(offsets, features, i, yaw);
    // Поправка tether накапливается внутри окна, в историю попадают уже поправленные позы.
    const sx = f(x) - prevX,
      sz = f(z) - prevZ;
    spotX += sx * cos(turn) + sz * sin(turn);
    spotZ += -sx * sin(turn) + sz * cos(turn);
    const dist = hypot(spotX, spotZ);
    if (dist > 1) {
      const pull = (0.015 * (dist - 1)) / dist;
      spotX *= 1 - pull;
      spotZ *= 1 - pull;
    }
    const pelvis = root(pose),
      off = wrap(yawOf(pelvis) + turn);
    if (abs(off) > 35 * rad) turn -= 0.02 * sign(off) * (abs(off) - 35 * rad);
    pose.set([spotX, features[i + 3], spotZ]);
    pose.set(mulY(turn, pelvis), 183);
    frames.push(pose);
  }
  return frames;
}
