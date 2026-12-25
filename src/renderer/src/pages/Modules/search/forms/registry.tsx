import type { SearchProviderKind } from '../types';
import type { SearchProviderFormProps } from './shared';
import { ApiKeyForm } from './ApiKeyForm';
import { SearxngForm } from './SearxngForm';
import { XaiSearchForm } from './XaiSearchForm';

// Реестр форм провайдеров поиска по kind. Brave/Tavily/Firecrawl/Ollama/MiniMax —
// одна параметризованная ApiKeyForm (name + apiKey идентичны), SearXNG — своя
// (baseURL), xAI — своя (ключ + model agentic-поиска). Добавить провайдера =
// запись здесь (+ при необходимости новая форма), не трогая детальную страницу.
// Аналог pages/Modules/providers/registry.ts.

export const SEARCH_PROVIDER_FORMS: Record<
  SearchProviderKind,
  (props: SearchProviderFormProps) => React.JSX.Element
> = {
  brave: (props) => <ApiKeyForm kind="brave" {...props} />,
  tavily: (props) => <ApiKeyForm kind="tavily" {...props} />,
  firecrawl: (props) => <ApiKeyForm kind="firecrawl" {...props} />,
  searxng: (props) => <SearxngForm {...props} />,
  ollama: (props) => <ApiKeyForm kind="ollama" {...props} />,
  minimax: (props) => <ApiKeyForm kind="minimax" {...props} />,
  xai: (props) => <XaiSearchForm {...props} />,
};
