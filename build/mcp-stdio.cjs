// Установка и упаковка используют один каталог встроенных MCP-серверов.
const { execFileSync } = require('node:child_process');
const { appendFileSync, cpSync, existsSync, readFileSync, readdirSync } = require('node:fs');
const { basename, join } = require('node:path');

const root = join(__dirname, '../resources/mcp-stdio');
const modules = join(root, 'node_modules');
const local = join(root, '../animation-packs');
const packs = ['uvi-motions', 'uvi-dances'];

function archives() {
  const files = existsSync(local) ? readdirSync(local).filter(file => file.endsWith('.tgz')) : [];
  if (!files.length) return [];
  return packs.map(name => {
    const matches = files.filter(file => file.startsWith(name + '-'));
    if (matches.length !== 1 || !/^\d+\.\d+\.\d+\.tgz$/.test(matches[0].slice(name.length + 1))) {
      throw new Error(`Expected one ${name}-<version>.tgz in ${local}`);
    }
    return join(local, matches[0]);
  });
}

// Сначала чистая установка Playwright. Оба архива добавляем вместе, чтобы npm
// сохранил оба пакета и их общий SDK без записи в публичные манифесты.
if (require.main === module) {
  const npm = (...args) => execFileSync(
    process.execPath,
    [process.env.npm_execpath, ...args, '--ignore-scripts', '--prefix', root],
    { stdio: 'inherit' },
  );
  const files = archives();
  npm('ci');
  if (files.length) npm('install', '--no-save', ...files);
}

module.exports = function packageStdio(context) {
  const mac = ['darwin', 'mas'].includes(context.electronPlatformName);
  const resources = mac
    ? join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : join(context.appOutDir, 'resources');
  const dest = join(resources, 'mcp-stdio');
  // Обе архитектуры universal уже прошли afterPack до объединения.
  if (mac && context.arch === 4 && existsSync(dest)) return;

  if (!existsSync(join(modules, '@playwright/mcp/cli.js'))) {
    throw new Error('Missing Playwright MCP server. Run npm run mcp-stdio:install');
  }
  const files = archives();
  const copy = key => cpSync(join(root, key), join(dest, key), {
    recursive: true,
    filter: file => !['.bin', '.DS_Store', '.package-lock.json'].includes(basename(file)) &&
      !file.endsWith('.map') && !file.endsWith('.tgz'),
  });
  if (!files.length) {
    // Без архивов берём только публичные зависимости, даже если в node_modules
    // остались установленные паки от предыдущей сборки.
    const { packages } = require('../resources/mcp-stdio/package-lock.json');
    for (const [key, pkg] of Object.entries(packages)) {
      if (!key || (pkg.optional && !existsSync(join(root, key)))) continue;
      copy(key);
    }
    return;
  }
  for (const name of packs) {
    const dir = join(modules, name);
    if (!existsSync(join(dir, 'package.json')) || !existsSync(join(dir, 'server.js')) ||
        !existsSync(join(dir, 'animations/manifest.json')) || !existsSync(join(dir, 'NOTICE.md')) ||
        !existsSync(join(modules, '@modelcontextprotocol/sdk/package.json'))) {
      throw new Error(`Missing files for ${name}. Run npm run mcp-stdio:install`);
    }
    const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (!files.includes(join(local, `${name}-${version}.tgz`))) {
      throw new Error(`Reinstall ${name} with npm run mcp-stdio:install`);
    }
  }
  const notice = join(local, 'NOTICE.txt');
  const credits = existsSync(notice) ? readFileSync(notice, 'utf8') : '';
  if (!credits.trim()) throw new Error(`Missing or empty animation pack notice: ${notice}`);
  copy('node_modules');
  appendFileSync(join(resources, 'THIRD_PARTY_NOTICES.txt'), '\n' + credits);
};
