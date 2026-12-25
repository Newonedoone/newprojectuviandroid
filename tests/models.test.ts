import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureOpenAni } from '../scripts/ensure-openani.cjs';
import { segment } from '../src/main/openani/audio';
import { loadBody } from '../src/main/openani/model';

test('OpenANI generates 12 finite poses from synthetic speech', async (t) => {
  const dir = join('resources', 'openani');
  for (const file of ['body.onnx', 'decoder.onnx']) {
    assert(existsSync(join(dir, file)), `Missing ${file}. Run npm run models:install.`);
  }

  const model = await loadBody(dir);
  t.after(() => model.release());
  const pcm = Float32Array.from(
    { length: 24000 },
    (_, i) => 0.1 * Math.sin((2 * Math.PI * 220 * i) / 24000),
  );
  const noise = Float32Array.from({ length: 192 }, (_, i) => Math.sin(i));
  const { input, poses } = await model.window(0, [segment(0, pcm)], [], {}, noise);

  assert(input.speaking);
  assert.equal(poses.length, 12);
  for (const pose of poses) {
    assert.equal(pose.length, 427);
    assert(pose.every(Number.isFinite));
  }
});

test('OpenANI verifies a replacement before repairing only the damaged graph', async (t) => {
  const source = join('resources', 'openani');
  const dir = await mkdtemp(join(tmpdir(), 'uvi-openani-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = process.env.HF_TOKEN;
  delete process.env.HF_TOKEN;
  t.after(() => {
    if (token !== undefined) process.env.HF_TOKEN = token;
  });
  const request = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request');
  });
  // Установщик пишет «Downloading» и при ответах из локальной копии.
  t.mock.method(console, 'log', () => undefined);

  // При отсутствии весов штатная проверка подскажет команду установки.
  await ensureOpenAni(source, true);
  for (const name of [
    'body.onnx',
    'decoder.onnx',
    'body.json',
    'mel.f32',
    'manifest.json',
    'LICENSE',
    'NOTICE',
  ]) {
    await copyFile(join(source, name), join(dir, name));
  }
  await ensureOpenAni(dir);
  assert.equal(request.mock.callCount(), 0);

  const decoder = join(dir, 'decoder.onnx');
  const original = await readFile(decoder);
  const damaged = Buffer.from(original);
  damaged[0] ^= 1;
  await writeFile(decoder, damaged);

  // Сервер оборвал передачу или прислал другой файл той же длины.
  const interrupted = new ReadableStream({
    start(controller) {
      controller.enqueue(original.subarray(0, 100));
    },
    pull(controller) {
      controller.error(Error('Interrupted download'));
    },
  });
  request.mock.mockImplementation(async () => new Response(interrupted));
  await assert.rejects(ensureOpenAni(dir), /Interrupted download/);
  assert.deepEqual(await readFile(decoder), damaged);
  request.mock.mockImplementation(async () => new Response(new Uint8Array(original.length)));
  await assert.rejects(ensureOpenAni(dir), /SHA-256 mismatch/);
  assert.deepEqual(await readFile(decoder), damaged);
  assert(!(await readdir(dir)).some((name) => name.endsWith('.part')));

  request.mock.resetCalls();
  request.mock.mockImplementation(async () => new Response(original));
  await ensureOpenAni(dir);
  assert.equal(request.mock.callCount(), 1);
  const [url] = request.mock.calls[0].arguments;
  assert(typeof url === 'string' && url.endsWith('/decoder.onnx'));
  assert.deepEqual(await readFile(decoder), original);
});
