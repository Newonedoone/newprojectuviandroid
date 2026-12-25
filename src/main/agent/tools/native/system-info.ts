// ============================================
// NATIVE TOOL — system_info
// ============================================
// Базовая информация о машине: ОС/архитектура, память, диск, CPU, аптайм. Node `os` +
// `fs.statfs` — кроссплатформенно, без OS-веток. Кейс «хватит ли места под загрузку»,
// «сколько у меня памяти». risk `sensitive`: отдаёт сведения о машине провайдеру.
// Hostname НЕ включаем (PII). Без аргументов.

import * as os from 'node:os';
import { promises as fsp } from 'node:fs';
import { z } from 'zod';
import { defineTool } from '../registry';

/** Байты → ГБ с одним знаком после запятой (для проговаривания). */
function toGB(bytes: number): number {
  return Math.round((bytes / 1e9) * 10) / 10;
}

const OS_NAMES: Record<string, string> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux',
};

export const systemInfoTool = defineTool({
  name: 'system_info',
  description:
    'Get basic information about the user\'s computer: OS, CPU, total/free memory, free disk space and uptime. Use for questions like "how much disk space / memory do I have" or "is there room for this".',
  inputSchema: z.object({}),
  risk: 'sensitive',
  speakLabel: 'Checking system info',
  execute: async () => {
    // Свободно/всего на диске домашнего тома (где обычно Desktop/Documents/Downloads).
    let disk: { freeGB: number; totalGB: number } | null = null;
    try {
      const s = await fsp.statfs(os.homedir());
      disk = { freeGB: toGB(s.bavail * s.bsize), totalGB: toGB(s.blocks * s.bsize) };
    } catch {
      // statfs может быть недоступен на части окружений — отдаём null без падения
    }

    const cpus = os.cpus();
    return {
      ok: true,
      os: OS_NAMES[process.platform] ?? process.platform,
      osVersion: os.release(),
      arch: os.arch(),
      cpu: { cores: cpus.length, model: cpus[0]?.model ?? 'unknown' },
      memory: { totalGB: toGB(os.totalmem()), freeGB: toGB(os.freemem()) },
      disk, // { freeGB, totalGB } домашнего тома, либо null
      uptimeHours: Math.round((os.uptime() / 3600) * 10) / 10,
    };
  },
});
