// ============================================
// LOAD_SKILL — Activation скилла (стандарт Agent Skills)
// ============================================
// Вторая стадия progressive disclosure: Discovery-блок промпта держит только
// name+description включённых скиллов, а полные инструкции модель подтягивает
// этим тулом по совпадению задачи с description (аналог recall — safe, read-only,
// читает ТОЛЬКО наш workspace/skills). Опциональный параметр file — третья
// стадия: дочитать reference-файл строго внутри папки скилла (белый список
// текстовых расширений и кап размера — в skills/readSkillForTool). Скрипты
// скиллов НЕ исполняются и через file не читаются.

import { z } from 'zod';
import { defineTool } from '../registry';
import { readSkillForTool } from '../../../skills';

/** Приписка к скиллу со scripts/: исполнение скриптов в UVI недоступно. */
const SCRIPTS_NOTE =
  'This skill bundles scripts, but script execution is not available here — achieve the goal with your regular tools instead.';

export const loadSkillTool = defineTool({
  name: 'load_skill',
  description:
    'Load the full instructions of one of your skills (listed in the "# Skills" section of your instructions). Call it with ONLY the skill\'s name BEFORE performing the task the skill covers, then follow the returned instructions. Do not pass "file" on that first call: it is only for LATER, when the returned instructions point to a bundled reference file.',
  inputSchema: z.object({
    name: z.string().min(1).describe('The skill name exactly as listed, e.g. "first-meeting".'),
    file: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Do NOT pass this on the first call — omit it to get the skill instructions and its file list. Relative path of a bundled reference file (e.g. "references/guide.md"), only when the instructions point to one.',
      ),
  }),
  risk: 'safe',
  speakLabel: 'Reading skill instructions',
  execute: async ({ name, file }) => {
    const result = await readSkillForTool(name, file);
    if (result.ok && 'instructions' in result && result.hasScripts) {
      // Приписка про скрипты дополняет возможную приписку файловой ветки, не затирает.
      return { ...result, note: [result.note, SCRIPTS_NOTE].filter(Boolean).join(' ') };
    }
    return result;
  },
});
