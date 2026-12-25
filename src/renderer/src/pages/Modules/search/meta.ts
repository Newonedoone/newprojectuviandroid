import { IconWorldSearch, type Icon } from '@tabler/icons-react';
import type { SearchProviderKind } from './types';

// Карточка Web Search и подсказки для каждого способа подключения.
// Тексты берём из пространства имён modules по ключам searchMeta.*.

/** Карточка «Web Search» на ModulesPage (4-я, рядом с STT/LLM/TTS) — иконка. */
export const SEARCH_CARD: { icon: Icon } = {
  icon: IconWorldSearch,
};

/**
 * Человекочитаемые подписи провайдеров поиска (селект + карточки).
 * НЕ переводятся: имена собственные (бренды).
 */
export const SEARCH_PROVIDER_KIND_LABELS: Record<SearchProviderKind, string> = {
  brave: 'Brave Search',
  tavily: 'Tavily',
  firecrawl: 'Firecrawl',
  // «Local» в подписи — существенно: это self-hosted движок, не облачный сервис.
  searxng: 'SearXNG Local',
  ollama: 'Ollama Web Search',
  minimax: 'MiniMax Search',
  xai: 'xAI (Grok) Search',
};

// Подсказки «где взять ключ/URL» (per kind) живут в i18n-неймспейсе
// `modules` (ключи form.searchHints.<kind>) — формы берут их через t(). Тройка
// ollama/minimax/xai: ключи те же, что у одноимённых AI-провайдеров.
