import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpeechFeed } from '../src/main/speech/feed';
import type { BodyBlock } from '../src/preload/openani';
import * as bus from '../src/renderer/src/lib/audio-bus';
import { BodyPlayback } from '../src/renderer/src/lib/body-playback';
import { SpeechClock } from '../src/renderer/src/lib/speech-clock';

test('Speech analysis delivers decoded and early PCM chunks once in playback order', async (t) => {
  const feed = new SpeechFeed();
  const clock = new SpeechClock();
  const received: number[][] = [];
  const end = Promise.withResolvers<void>();
  const off = feed.subscribe('mouth', (event) => {
    if (event.type === 'samples') received.push([event.index, event.samples[0]]);
    if (event.type === 'end') end.resolve();
  });
  t.after(off);

  // PCM уже есть в main, а предыдущий WAV ещё декодируется в Home.
  const key = { turnId: 2, playEpoch: 1 };
  const data = Uint8Array.of(0, 64);
  const buffer = { length: 1, sampleRate: 24000, duration: 1 / 24000 };
  feed.sent({ turnId: 1, index: 0, format: 'wav', data });
  feed.cancel();
  feed.sent({ turnId: 2, index: 0, format: 'wav', data });
  feed.sent({ turnId: 2, index: 1, format: 'pcm', data });
  feed.receive(clock.schedule(key, 0, 0, buffer));
  const decoded = {
    ...key,
    type: 'decoded' as const,
    index: 0,
    offset: 0,
    samples: Float32Array.of(1),
  };
  feed.receive({ ...decoded, turnId: 1, samples: Float32Array.of(-1) });
  feed.receive(decoded);
  feed.receive(decoded);
  feed.receive(clock.schedule(key, 1, buffer.duration, buffer));
  feed.synthesized(2);
  feed.receive({ ...key, type: 'end' });
  await end.promise;
  assert.deepEqual(received, [
    [0, 1],
    [1, 0.5],
  ]);
});

test('Stop cancels pending audio and a late decode cannot restart the previous turn', async (t) => {
  const resume = Promise.withResolvers<void>();
  const decode = Promise.withResolvers<{ duration: number }>();
  const starts: number[] = [];
  const ctx = {
    currentTime: 1,
    state: 'suspended',
    resume: () => resume.promise,
    decodeAudioData: () => decode.promise,
    createAnalyser: () => ({ frequencyBinCount: 128 }),
    createBuffer: (_channels: number, length: number, sampleRate: number) => ({
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      connect: () => undefined,
      stop: () => undefined,
      start: (when: number) => starts.push(when),
    }),
  };

  const globals = {
    AudioContext: class {
      constructor() {
        return ctx;
      }
    },
    window: { electronAgent: { speechAudio: () => undefined } },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  t.after(() => bus.stop());

  const pcm = {
    turnId: 1,
    index: 0,
    format: 'pcm' as const,
    data: new ArrayBuffer(4800),
    sampleRate: 24000,
  };
  const waiting = bus.enqueue(pcm);
  bus.stop();
  ctx.state = 'running';
  resume.resolve();
  await waiting;
  assert.deepEqual(starts, []);

  const old = bus.enqueue({ ...pcm, turnId: 2, format: 'wav', analyze: true });
  bus.stop();
  const next = { ...pcm, turnId: 3, analyze: true };
  await bus.enqueue(next);
  decode.resolve({ duration: 0.2 });
  await old;
  assert.equal(bus.speechPosition()?.turnId, 3);
  await bus.enqueue({ ...next, index: 1 });
  assert.equal(starts.length, 2);
  assert.equal(starts[1], starts[0] + pcm.data.byteLength / 2 / pcm.sampleRate);
  assert.equal(bus.speechPosition()?.playEpoch, bus.playbackEpoch());
});

test('Gestures skip late poses, recover at the current audio position and stop on cancel', () => {
  const playback = new BodyPlayback();
  const key = { turnId: 1, playEpoch: 0, segment: 0 };
  function push(first: number): void {
    const block: BodyBlock = {
      ...key,
      first,
      poses: new Float32Array(12 * 427),
      rest: new Float32Array(427),
      anchor: new Float32Array(427),
      origin: new Float32Array(3),
      end: null,
    };
    playback.push(block);
  }
  const read = (position: number): BodyBlock | undefined =>
    playback.read({ ...key, type: 'position', position, duration: 4, running: true, device: true });

  push(0);
  push(12);
  assert.equal(read(0)?.first, 0);
  assert.equal(read(0.6)?.first, 12);
  assert(playback.weight > 0);
  assert.equal(read(0.9), undefined);
  assert.equal(playback.weight, 0);

  // Хвоста запоздавшего блока не хватает для возврата посреди фразы.
  push(24);
  assert.equal(read(1.1), undefined);
  push(48);
  push(60);
  assert.equal(read(1.7)?.first, 48);
  assert.equal(read(2.2)?.first, 60);
  assert(playback.weight > 0);
  playback.push(null);
  assert.equal(read(2.3), undefined);
  assert.equal(playback.weight, 0);
});
