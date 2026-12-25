import type { BodyBlock } from '../../../../preload/openani';
import { BodyPlayback } from '../body-playback';
import type { PoseSource } from './layer';
import { readLegPose, type LegPose } from './leg-motion';
import type { Pose, PoseFilter, PoseSample } from './poses';

type Subscribe = (receive: (block: BodyBlock | null) => void) => () => void;

export function bindPlayback(filter: PoseFilter, subscribe: Subscribe): PoseSource {
  const playback = new BodyPlayback();
  const prepared = new WeakMap<BodyBlock, Pose[]>();
  let prior: BodyBlock | null = null;
  let sample: PoseSample | undefined;
  function legAt(frame: number): LegPose | undefined {
    const block = playback.blockAt(frame);
    if (block && (block.end === null || frame < block.end))
      return readLegPose(block.poses, frame - block.first);
    return undefined;
  }
  const dispose = subscribe((block) => {
    if (!block) {
      playback.push(null);
      prior = null;
      filter.reset();
      return;
    }
    if (
      !prior ||
      prior.turnId !== block.turnId ||
      prior.playEpoch !== block.playEpoch ||
      prior.segment !== block.segment ||
      prior.first + 12 !== block.first
    )
      filter.reset();
    try {
      // Перенос всей порции при доставке, до ближайшего кадра.
      const poses = filter.prepare(block, block.first, block.end ?? Infinity);
      prepared.set(block, filter.smoothArms(poses));
      playback.push(block);
      prior = block;
    } catch {
      filter.reset();
      prior = null;
      playback.push(null);
      console.warn('[OpenANI] Invalid pose window');
    }
  });

  return {
    read(time) {
      const current = playback.read(time);
      if (!current || !time) return;
      const poses = prepared.get(current)!;
      const frame = time.position * 30 - current.first;
      const i = Math.floor(frame);
      const a = poses[i];
      const b = poses[i + 1] ?? (playback.next && prepared.get(playback.next)?.[0]) ?? a;
      a.sampled = b.sampled = true;
      sample ??= { a, b, weight: 0, fraction: 0, legAt };
      sample.a = a;
      sample.b = b;
      sample.fraction = frame - i;
      sample.weight = playback.weight;
      return sample;
    },
    dispose,
  };
}
