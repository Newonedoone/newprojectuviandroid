import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function hasAnimationPack(resources: string, id: string, packaged: boolean): boolean {
  const modules = join(resources, 'mcp-stdio', 'node_modules');
  const dir = join(modules, id);
  if (!existsSync(join(dir, 'server.js')) || !existsSync(join(dir, 'animations/manifest.json'))) {
    return false;
  }
  if (!existsSync(join(modules, '@modelcontextprotocol/sdk/package.json'))) return false;
  // В дистрибутив архивы не входят. В dev после удаления или замены архива
  // старый пакет может оставаться в node_modules до следующей установки.
  try {
    const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return packaged || existsSync(join(resources, 'animation-packs', `${id}-${version}.tgz`));
  } catch {
    return false;
  }
}
