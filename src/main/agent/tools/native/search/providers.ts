// ============================================
// WEB SEARCH — per-provider адаптеры
// ============================================
// Нормализуют ответ каждого провайдера поиска в WebSearchResult[]. Сеть — Electron
// net.fetch (Node, мимо CSP renderer), как в src/main/ai/*. Усечение/ограничение
// числа результатов — выше, в инструменте web_search; здесь только запрос + маппинг.
// signal пробрасывается в net.fetch (Stop/таймаут хода обрывают запрос).

import { net } from 'electron';
import type { SearchProviderConfig, XaiSearchProvider } from '../../../../search/types';
import { AGENT_CONFIG as CFG } from '../../../config';
import { stripTags, type WebSearchResponse, type WebSearchResult } from './shared';

// Фиксированные API-эндпоинты провайдеров (адреса сервисов) вынесены в конфиг —
// см. AGENT_CONFIG.tools.web.endpoints.
const ENDPOINTS = CFG.tools.web.endpoints;

export interface SearchRunOptions {
  signal?: AbortSignal;
  /** Сколько результатов запросить/оставить. */
  limit: number;
}

// Общий GET/POST + разбор JSON с понятной ошибкой (тело провайдера обрезаем).
async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
  const res = await net.fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

// --- Brave Search API (заголовок X-Subscription-Token) ---
async function searchBrave(
  apiKey: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const url = `${ENDPOINTS.brave}?q=${encodeURIComponent(query)}&count=${opts.limit}`;
  const data = (await fetchJson(url, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
    signal: opts.signal,
  })) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
  return {
    results: (data.web?.results ?? []).map((r) => ({
      title: stripTags(r.title ?? ''),
      url: r.url ?? '',
      snippet: stripTags(r.description ?? ''),
    })),
  };
}

// --- Tavily (Authorization: Bearer; POST JSON; include_answer → готовая выжимка) ---
async function searchTavily(
  apiKey: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const data = (await fetchJson(ENDPOINTS.tavily, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    // include_answer: true — Tavily синтезирует короткий ответ из выдачи (агент
    // отвечает им, не открывая страницы). Уникально для Tavily; прочие — только сниппеты.
    body: JSON.stringify({ query, max_results: opts.limit, include_answer: true }),
    signal: opts.signal,
  })) as { results?: Array<{ title?: string; url?: string; content?: string }>; answer?: string };
  return {
    results: (data.results ?? []).map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      snippet: r.content ?? '',
    })),
    ...(data.answer ? { answer: data.answer } : {}),
  };
}

// --- Firecrawl (Authorization: Bearer; POST JSON; /v2/search) ---
async function searchFirecrawl(
  apiKey: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const response = (await fetchJson(ENDPOINTS.firecrawl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, limit: opts.limit }),
    signal: opts.signal,
  })) as {
    success: boolean;
    error?: string;
    data?: { web?: Array<{ title?: string; url?: string; description?: string }> };
  };
  if (response.success === false) {
    throw new Error(`Firecrawl: ${response.error ?? 'Search failed'}`);
  }
  return {
    results: (response.data?.web ?? []).map((r) => ({
      title: r.title ?? r.url ?? '',
      url: r.url ?? '',
      snippet: r.description ?? '',
    })),
  };
}

// --- SearXNG (self-hosted; ключ не нужен; JSON-формат должен быть включён) ---
async function searchSearxng(
  baseURL: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const base = baseURL.replace(/\/+$/, '');
  const url = `${base}/search?q=${encodeURIComponent(query)}&format=json`;
  const data = (await fetchJson(url, { signal: opts.signal })) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return {
    results: (data.results ?? []).slice(0, opts.limit).map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      snippet: r.content ?? '',
    })),
  };
}

// --- Ollama Web Search (hosted ollama.com; Bearer — тот же ключ, что ollama-cloud) ---
// POST {query, max_results} →
// {results: [{title, url, content}]}. content у Ollama длинный (кусок страницы,
// не короткий сниппет) — усечение сделает web_search выше (snippetChars).
async function searchOllama(
  apiKey: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const data = (await fetchJson(ENDPOINTS.ollama, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    // Ollama по умолчанию возвращает 3 результата, максимум — 10.
    body: JSON.stringify({ query, max_results: Math.min(opts.limit, 10) }),
    signal: opts.signal,
  })) as { results?: Array<{ title?: string; url?: string; content?: string }> };
  return {
    results: (data.results ?? []).map((r) => ({
      title: r.title ?? r.url ?? '',
      url: r.url ?? '',
      snippet: r.content ?? '',
    })),
  };
}

// --- MiniMax Search (coding_plan/search; обычный platform-ключ) ---
// Wire восстановлен из официального MCP-пакета MiniMax и подтверждён пробой:
// POST {q} → {organic: [{title, link, snippet, date}], base_resp}. Параметра числа
// результатов у API нет — trim на нашей стороне. Ошибки уровня API приходят с
// HTTP 200 и ненулевым base_resp.status_code (стандартный конверт MiniMax).
async function searchMinimax(
  apiKey: string,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const data = (await fetchJson(ENDPOINTS.minimax, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ q: query }),
    signal: opts.signal,
  })) as {
    organic?: Array<{ title?: string; link?: string; snippet?: string; date?: string }>;
    base_resp?: { status_code?: number; status_msg?: string };
  };
  if (data.base_resp && data.base_resp.status_code !== 0) {
    throw new Error(
      `MiniMax ${data.base_resp.status_code}: ${data.base_resp.status_msg ?? 'unknown error'}`,
    );
  }
  return {
    results: (data.organic ?? []).slice(0, opts.limit).map((r) => ({
      title: r.title ?? r.link ?? '',
      url: r.link ?? '',
      // Дата публикации полезна агенту для свежести — приклеиваем к сниппету.
      snippet: r.date ? `${r.snippet ?? ''} (${r.date})` : (r.snippet ?? ''),
    })),
  };
}

// --- xAI agentic search (Responses API + server-side тул web_search) ---
// В Responses API модель xAI сама решает, сколько раз вызвать web_search.
// В answer возвращаем текст ответа, в results — ссылки из url_citation.
// При необходимости агент может прочитать страницу через web_fetch.
// Старый вариант через search_parameters в chat/completions возвращал 410.
async function searchXai(
  provider: XaiSearchProvider,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  const data = (await fetchJson(ENDPOINTS.xaiResponses, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      input: [{ role: 'user', content: query }],
      tools: [{ type: 'web_search' }],
    }),
    signal: opts.signal,
  })) as {
    output?: Array<{
      type?: string;
      content?: Array<{
        type?: string;
        text?: string;
        annotations?: Array<{ type?: string; url?: string }>;
      }>;
    }>;
  };
  const texts: string[] = [];
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type !== 'output_text') continue;
      if (part.text) texts.push(part.text);
      for (const ann of part.annotations ?? []) {
        if (ann.type !== 'url_citation' || !ann.url || seen.has(ann.url)) continue;
        seen.add(ann.url);
        results.push({ title: ann.url, url: ann.url, snippet: '' });
      }
    }
  }
  const answer = texts.join(' ').trim();
  return { results: results.slice(0, opts.limit), ...(answer ? { answer } : {}) };
}

/** Выполнить поиск через выбранный провайдер. */
export async function runWebSearch(
  provider: SearchProviderConfig,
  query: string,
  opts: SearchRunOptions,
): Promise<WebSearchResponse> {
  switch (provider.kind) {
    case 'brave':
      return searchBrave(provider.apiKey, query, opts);
    case 'tavily':
      return searchTavily(provider.apiKey, query, opts);
    case 'firecrawl':
      return searchFirecrawl(provider.apiKey, query, opts);
    case 'searxng':
      return searchSearxng(provider.baseURL, query, opts);
    case 'ollama':
      return searchOllama(provider.apiKey, query, opts);
    case 'minimax':
      return searchMinimax(provider.apiKey, query, opts);
    case 'xai':
      return searchXai(provider, query, opts);
  }
}
