// ============================================
// NATIVE TOOL — web_search
// ============================================
// Ищем через выбранного провайдера из раздела UI «Web Search».
// Ограничиваем число результатов и длину выдержек, чтобы сократить
// контекст следующего запроса к модели. Запросы к сервисам выполняют
// адаптеры в tools/native/search/providers.ts.

import { z } from 'zod';
import { defineTool } from '../registry';
import { AGENT_CONFIG as CFG } from '../../config';
import { getActiveSearchProvider, isSearchDisabled } from '../../../search';
import { runWebSearch } from './search/providers';
import { truncate } from './search/shared';

export const webSearchTool = defineTool({
  name: 'web_search',
  description:
    'Search the web for current, real-time information (news, weather, prices, facts that may be beyond your training data). Returns a short list of results with titles, URLs and snippets. Use web_fetch afterwards to read a specific result in full.',
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .describe('The search query, phrased as you would type it into a search engine.'),
  }),
  risk: 'sensitive',
  speakLabel: 'Searching the web',
  voiceNote: true, // внешнее/медленное действие — проговаривание
  execute: async ({ query }, { signal }) => {
    const provider = getActiveSearchProvider();
    if (!provider) {
      // Свитчер раздела выключен — совет «включи», а не «настрой».
      if (isSearchDisabled()) {
        return {
          ok: false,
          error:
            'Web search is turned off in settings. Tell the user to flip the Web Search switch back on in the Modules section if they want you to search.',
        };
      }
      // Бесплатного дефолта нет — нужен выбранный провайдер. Даём модели осмысленный
      // совет, чтобы агент подсказал пользователю настроить поиск.
      return {
        ok: false,
        error:
          'No web search provider is configured. Tell the user to open Web Search settings and add and select a provider (Brave, Tavily, Firecrawl or SearXNG) before searching.',
      };
    }
    const cfg = CFG.tools.web;
    try {
      const { results, answer } = await runWebSearch(provider, query, {
        signal,
        limit: cfg.maxResults,
      });
      const compact = results.slice(0, cfg.maxResults).map((r) => ({
        title: truncate(r.title, 160),
        url: r.url,
        snippet: truncate(r.snippet, cfg.snippetChars),
      }));
      return {
        ok: true,
        provider: provider.kind,
        query,
        // Готовая выжимка провайдера (Tavily) — агент может ответить ей без web_fetch.
        ...(answer ? { answer: truncate(answer, cfg.answerChars) } : {}),
        results: compact,
        ...(compact.length === 0 && !answer ? { note: 'No results found.' } : {}),
      };
    } catch (e) {
      return {
        ok: false,
        error: `Web search failed: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  },
});
