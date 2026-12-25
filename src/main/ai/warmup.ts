// ============================================
// WARMUP — прогрев соединений к провайдерам (main)
// ============================================
// На первом ходе подключение к TTS и LLM может добавить несколько секунд.
// Заранее устанавливаем соединения к хостам
// АКТИВНЫХ провайдеров всех трёх модулей лёгким HEAD-запросом — Chromium держит
// использованный keep-alive сокет в пуле, и первый реальный запрос пайплайна уходит
// по тёплому соединению (а если сокет успел закрыться — остаётся TLS session
// resumption + DNS-кэш, это тоже минус сотни мс).
//
// Точки вызова: refreshProviders оркестратора (старт приложения + смена провайдера)
// и `agent:warmup` от renderer'а (начало захвата речи — к концу реплики соединения
// гарантированно тёплые). Троттлинг per-origin: прогрев дешёвый, но дёргать хосты
// на каждый онсет речи незачем.

import { net } from 'electron';
import { getActiveProvider } from '../modules';
import { resolveBaseURL, type ModuleId } from '../modules/types';

// Прогретый origin считается тёплым столько мс (использованный keep-alive сокет
// Chromium живёт минуты; реальные запросы пайплайна тоже продлевают ему жизнь).
const WARM_TTL_MS = 60_000;
// Предохранитель на зависший прогрев: соединение бросаем, пайплайн от него не зависит.
const WARMUP_TIMEOUT_MS = 10_000;

const lastWarmedAt = new Map<string, number>();

/** Прогреть соединения к хостам активных провайдеров STT/LLM/TTS (fire-and-forget). */
export function warmupProviderConnections(reason: string): void {
  const origins = new Set<string>();
  for (const module of ['stt', 'llm', 'tts'] as ModuleId[]) {
    const provider = getActiveProvider(module);
    if (!provider) continue;
    try {
      origins.add(new URL(resolveBaseURL(provider)).origin);
    } catch {
      // кастомный baseURL (local/openai-compatible) может быть невалиден — молча мимо
    }
  }
  for (const origin of origins) warmOrigin(origin, reason);
}

function warmOrigin(origin: string, reason: string): void {
  const last = lastWarmedAt.get(origin) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return;
  lastWarmedAt.set(origin, Date.now());

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), WARMUP_TIMEOUT_MS);
  const t0 = Date.now();
  // Тело/статус ответа не важны (404/405 годятся) — важен установленный канал в пуле.
  net
    .fetch(origin, { method: 'HEAD', signal: abort.signal, redirect: 'manual' })
    .then((res) => {
      console.log(`[Warmup] ${origin} → ${res.status} in ${Date.now() - t0}ms (${reason})`);
    })
    .catch((e) => {
      // После ошибки разрешаем повтор сразу. Например, сеть может появиться уже
      // после старта приложения. Таймаут ограничивает длительность попытки.
      lastWarmedAt.delete(origin);
      console.log(`[Warmup] ${origin} failed (${reason}):`, e?.message ?? e);
    })
    .finally(() => clearTimeout(timer));
}
