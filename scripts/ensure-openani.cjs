// Установка весов OpenANI-1 для dev и сборки. В приложение этот скрипт не входит.
// Версия на Hub и SHA-256 манифеста привязаны к той же модели, что и исполнитель.
const { createHash, randomUUID } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { access, open, readFile, rename, stat, unlink } = require('node:fs/promises');
const { join } = require('node:path');
const { revision, manifestSha256 } = require('../src/main/openani/release.json');

const directory = join(__dirname, '../resources/openani');
const baseURL = `https://huggingface.co/eldaruma/OpenANI-1-ONNX/resolve/${revision}/models`;

async function checkedData(dir, name, sha256) {
  const bytes = await readFile(join(dir, name));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw Error(`Invalid ${name}. Restore resources/openani from Git.`);
  }
  return bytes;
}

async function validGraph(file, spec) {
  try {
    if ((await stat(file)).size !== spec.bytes) return false;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === spec.sha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function download(file, name, spec) {
  console.log(`[OpenANI] Downloading ${name} (${spec.bytes} bytes)`);
  const token = process.env.HF_TOKEN?.trim();
  const response = await fetch(`${baseURL}/${name}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(300_000),
  }).catch((error) => {
    // Детали ошибки fetch могут содержать заголовки запроса или подписанный URL.
    const reason = error.name === 'TimeoutError' ? 'timed out' : 'network error';
    throw Error(`Cannot download ${name} (${reason}). Retry with npm run models:install.`);
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    const hint = [401, 403, 404].includes(response.status)
      ? ' For a private repository, set HF_TOKEN with read access.'
      : '';
    throw Error(`Cannot download ${name} (HTTP ${response.status}).${hint}`);
  }

  // Временный файл рядом с целью. При сетевой ошибке или неверном хеше
  // прежний файл остаётся на месте, следующий запуск повторит попытку.
  const temp = `${file}.${randomUUID()}.part`;
  const handle = await open(temp, 'wx');
  try {
    try {
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > spec.bytes) throw Error(`Oversized download for ${name}`);
        await handle.writeFile(chunk);
      }
    } finally {
      await handle.close();
    }
    if (!(await validGraph(temp, spec))) throw Error(`Size or SHA-256 mismatch for ${name}`);
    await rename(temp, file);
  } catch (error) {
    await unlink(temp);
    throw error;
  }
}

async function ensureOpenAni(dir = directory, checkOnly = false) {
  await access(join(dir, 'LICENSE'));
  await access(join(dir, 'NOTICE'));
  const manifest = JSON.parse(await checkedData(dir, 'manifest.json', manifestSha256));
  for (const name of ['body.json', 'mel.f32']) {
    await checkedData(dir, name, manifest.data[name]);
  }
  for (const key of ['body', 'decoder']) {
    const name = `${key}.onnx`;
    const file = join(dir, name);
    const spec = manifest.graphs[key];
    if (await validGraph(file, spec)) continue;
    if (checkOnly) throw Error(`Missing or invalid ${name}. Run npm run models:install.`);
    await download(file, name, spec);
  }
  console.log('[OpenANI] Body model verified');
}

// electron-builder вызывает именованный хук для каждой целевой архитектуры.
async function beforePack() {
  await ensureOpenAni(directory, true);
  await access(join(__dirname, '../out/main/openani.js'));
}

module.exports = { ensureOpenAni, beforePack };

if (require.main === module) {
  ensureOpenAni(directory, process.argv.includes('--check')).catch((error) => {
    console.error('[OpenANI]', error.message);
    process.exitCode = 1;
  });
}
