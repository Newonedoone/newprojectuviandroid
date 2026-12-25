// ============================================
// COMPACT_CONVERSATION — компакция по просьбе/согласию
// ============================================
// По просьбе пользователя или с его согласия модель вызывает compact_conversation.
// Инструмент ставит флаг через requestCompaction. Оркестратор выполняет
// runCompaction в конце хода, чтобы не менять messages во время генерации.

import { z } from 'zod';
import { defineTool } from '../registry';
import { requestCompaction } from '../../compaction';

export const compactConversationTool = defineTool({
  name: 'compact_conversation',
  description:
    'Compact (condense) the current conversation: summarize everything discussed so far into a ' +
    'checkpoint and continue from that summary to free up context. The full history is preserved; ' +
    'only the working context is condensed. Call this when the user asks to compact, condense, ' +
    'shorten, summarize, "sum up", or "tidy up" the conversation, or to free up or clear the ' +
    'context — these are synonyms, in any language. Also call it after you offered to compact and ' +
    'the user agreed. The compaction takes effect at the end of this turn, so briefly confirm to ' +
    'the user — you may give a one-sentence recap of what you talked about.',
  inputSchema: z.object({}),
  risk: 'safe',
  speakLabel: 'Summarizing our conversation',
  execute: () => {
    requestCompaction();
    return {
      ok: true,
      scheduled: true,
      note: 'The conversation will be compacted at the end of this turn.',
    };
  },
});
