// При упаковке удаляем из app.asar.unpacked бинарники onnxruntime-node для других
// платформ и архитектур. Пакет содержит шесть вариантов (~250 МБ), обычной сборке
// нужен один (~35 МБ).
//
// Почему хук, а НЕ '!'-исключения в per-platform `files` (mac.files/win.files/...):
// такая секция ломает мерж конфига electron-builder — top-level files нормализуется в
// объект-fileset, и перестают применяться И дефолтные исключения (папка dist, .git),
// и локальные исключения. В архив попадают исходники и предыдущие сборки.
// Поэтому фильтруем уже собранное дерево.

const { rmSync, existsSync, readdirSync } = require('node:fs');
const path = require('node:path');

// Enum Arch electron-builder'а: 0=ia32, 1=x64, 2=armv7l, 3=arm64, 4=universal.
// Для universal имени нет (undefined) — держим ОБЕ архитектуры своей платформы.
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64' };

module.exports = async function pruneOnnxruntime(context) {
  const platform = context.electronPlatformName; // 'darwin' | 'mas' | 'win32' | 'linux'
  const keepPlatform = platform === 'mas' ? 'darwin' : platform; // имена папок пакета
  const keepArch = ARCH_NAMES[context.arch];

  const unpacked =
    platform === 'darwin' || platform === 'mas'
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources',
          'app.asar.unpacked',
        )
      : path.join(context.appOutDir, 'resources', 'app.asar.unpacked');

  const bin = path.join(unpacked, 'node_modules', 'onnxruntime-node', 'bin');
  if (!existsSync(bin)) return; // пакета нет в сборке — нечего резать

  const removed = [];
  // Раскладка пакета: bin/napi-v*/<platform>/<arch>/…
  for (const napi of readdirSync(bin)) {
    const napiDir = path.join(bin, napi);
    for (const plat of readdirSync(napiDir)) {
      const platDir = path.join(napiDir, plat);
      if (plat !== keepPlatform) {
        rmSync(platDir, { recursive: true, force: true });
        removed.push(path.relative(bin, platDir));
        continue;
      }
      if (!keepArch) continue; // universal-сборка — обе арки нужны
      for (const arch of readdirSync(platDir)) {
        if (arch !== keepArch) {
          const archDir = path.join(platDir, arch);
          rmSync(archDir, { recursive: true, force: true });
          removed.push(path.relative(bin, archDir));
        }
      }
    }
  }
  console.log(
    `  • prune-onnxruntime: kept ${keepPlatform}/${keepArch ?? 'universal'}, ` +
      `removed [${removed.join(', ')}]`,
  );
};
