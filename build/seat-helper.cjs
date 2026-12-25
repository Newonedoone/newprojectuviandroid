// В dev достаточно архитектуры хоста. При упаковке на Mac кладём
// universal Mach-O в обе версии, на Windows и Linux собираем под архитектуру пакета.
const { execFileSync } = require('node:child_process');
const { chmodSync, copyFileSync, mkdirSync, renameSync, statSync } = require('node:fs');
const { join } = require('node:path');

const nativeDir = join(__dirname, '../native/companion-seat');
const source = join(nativeDir, 'macos/windows.swift');
const cache = join(__dirname, '../out/seat');
const name = 'uvi-window-list';
const xcrun = (...args) => execFileSync('xcrun', args, { stdio: 'inherit' });

function cached(path, sources) {
  const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
  return modified && [__filename, ...sources].every(file => modified >= statSync(file).mtimeMs);
}

function prepareMac(arch) {
  const path = join(cache, name + '-' + arch);
  if (cached(path, [source])) return path;
  mkdirSync(cache, { recursive: true });
  const temp = path + '.' + process.pid;
  if (arch === 'universal') {
    xcrun('lipo', '-create', prepareMac('x86_64'), prepareMac('arm64'), '-output', temp);
  } else {
    const sdk = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim();
    xcrun('swiftc', '-O', '-sdk', sdk, '-module-cache-path', join(cache, 'modules'),
      '-target', arch + '-apple-macosx12.0', source, '-o', temp);
  }
  chmodSync(temp, 0o755);
  renameSync(temp, path);
  return path;
}

function localGoVersion(options) {
  const minimum = '1.26';
  const help = `Install Go ${minimum} or newer from https://go.dev/dl/ and put it on PATH.`;
  let version;
  try {
    version = execFileSync('go', ['env', 'GOVERSION'], options).trim();
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'Go was not found on PATH.' : 'Could not run go env GOVERSION.';
    throw new Error(`${reason} ${help}`);
  }
  const release = /^go(\d+\.\d+)(?:\.\d+)?(?:$|[-+ ])/.exec(version);
  if (!release || release[1].localeCompare(minimum, 'en', { numeric: true }) < 0) {
    throw new Error(`Found ${version || 'an unknown Go version'}. ${help}`);
  }
  return version;
}

// Сверяем версию в самом бинарнике, включая патч. Устаревший или повреждённый
// файл пересобираем, даже если исходники с прошлого запуска не менялись.
function builtWithGo(path, version, options) {
  try {
    const info = execFileSync('go', ['version', '-m', '-json', path], options);
    return JSON.parse(info).GoVersion === version;
  } catch {
    return false;
  }
}

// xgb нужен только для X11. В Windows компилируем два файла вне модуля
// Linux, без доступа к сети. Обоим достаточно Go без CGO и системных SDK.
function prepareGo(platform, arch) {
  const linux = platform === 'linux';
  const goArch = { x64: 'amd64', arm64: 'arm64', ia32: '386', armv7l: 'arm' }[arch];
  if (!goArch || (!linux && goArch === 'arm')) {
    throw new Error(`Unsupported window helper target: ${platform}/${arch}`);
  }
  const cwd = join(nativeDir, linux ? 'x11' : 'win32');
  const inputs = linux ? ['main.go', 'windows.go', 'input.go', 'go.mod', 'go.sum'] : ['main_windows.go', 'surfaces.go'];
  const path = join(cache, linux ? `${name}-linux-${arch}` : `${name}-${arch}.exe`);
  const env = {
    ...process.env, GOOS: linux ? 'linux' : 'windows', GOARCH: goArch, CGO_ENABLED: '0',
    GOWORK: 'off', GOTOOLCHAIN: 'local', GOCACHE: join(cache, 'go-cache'),
    ...(!linux && { GOPROXY: 'off' }),
    ...(goArch === 'arm' && { GOARM: '7' }),
  };
  const options = { cwd, env, windowsHide: true, encoding: 'utf8', stdio: 'pipe' };
  const version = localGoVersion(options);
  if (cached(path, inputs.map(file => join(cwd, file))) && builtWithGo(path, version, options)) {
    return path;
  }
  mkdirSync(cache, { recursive: true });
  const temp = path + '.' + process.pid + (linux ? '' : '.exe');
  const args = ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', temp];
  execFileSync('go', [...args, ...(linux ? ['-mod=readonly', '.'] : inputs)], {
    cwd, env, stdio: 'inherit', windowsHide: true,
  });
  if (linux) chmodSync(temp, 0o755);
  renameSync(temp, path);
  return path;
}

function prepareLocalHelper() {
  if (process.argv[2] === '--win') prepareGo('win32', process.argv[3] || 'x64');
  else if (process.argv[2] === '--linux') prepareGo('linux', process.argv[3] || 'x64');
  else if (process.platform === 'win32' || process.platform === 'linux') {
    prepareGo(process.platform, process.arch === 'arm' ? 'armv7l' : process.arch);
  } else if (process.platform === 'darwin') prepareMac(process.arch === 'arm64' ? 'arm64' : 'x86_64');
}

if (require.main === module) {
  try {
    prepareLocalHelper();
  } catch (error) {
    console.error(`[${name}] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = function packageSeatHelper(context) {
  const platform = context.electronPlatformName;
  if (platform === 'win32' || platform === 'linux') {
    const arch = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64' }[context.arch];
    const target = join(context.appOutDir, 'resources', platform === 'linux' ? name : name + '.exe');
    copyFileSync(prepareGo(platform, arch), target);
    if (platform === 'linux') chmodSync(target, 0o755);
    return;
  }
  if (platform !== 'darwin') return;
  const dir = join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Helpers');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, name);
  copyFileSync(prepareMac('universal'), target);
  chmodSync(target, 0o755);
  xcrun('lipo', target, '-verify_arch', 'x86_64', 'arm64');
};
