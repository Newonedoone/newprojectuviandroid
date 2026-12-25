// ============================================
// WEB TOOLS — общие хелперы
// ============================================
// Нормализованная форма результата поиска (единая для всех провайдеров) + утилиты
// усечения/очистки текста. Голосовая специфика: всё, что уходит в ответ модели,
// должно быть компактным (его проговаривает TTS) — отсюда truncate и strip-хелперы.
// Используют web_search (сниппеты) и web_fetch (текст страницы + fallback-strip).

/** Нормализованный результат поиска (общий для brave/tavily/firecrawl/searxng). */
export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Ответ адаптера поиска: список результатов + опц. готовая выжимка-ответ от
 * провайдера (сейчас — Tavily include_answer). `answer` позволяет агенту ответить
 * прямо из выдачи, не открывая страницы (web_fetch).
 */
export interface WebSearchResponse {
  results: WebSearchResult[];
  answer?: string;
}

/** Усечь строку до max символов, добавив «…» при обрезке. Пустой/невалидный вход → ''. */
export function truncate(text: string, max: number): string {
  const t = (text ?? '').trim();
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

// Минимальный набор HTML-сущностей (провайдеры часто шлют &amp;/&#39; в сниппетах,
// страницы — в тексте). Числовые (&#NNN;) разворачиваем отдельной веткой.
const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
};

export function decodeEntities(text: string): string {
  return text
    .replace(/&amp;|&lt;|&gt;|&quot;|&#39;|&#x27;|&nbsp;/g, (m) => NAMED_ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, d: string) => {
      const code = Number(d);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

/** Схлопнуть пробелы/переводы строк в одиночные пробелы (компактность/проговаривание). */
export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Срезать HTML-теги и декодировать сущности (сниппеты результатов поиска). */
export function stripTags(html: string): string {
  return normalizeWhitespace(decodeEntities(html.replace(/<[^>]+>/g, ' ')));
}

/** Грубое извлечение текста из полной HTML-страницы (fallback web_fetch, когда readability пуст). */
export function htmlToPlainText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  return stripTags(cleaned);
}

/** Заголовок страницы из <title> (фолбэк, когда readability не дал title). */
export function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? normalizeWhitespace(decodeEntities(m[1])) : '';
}
