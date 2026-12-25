// ============================================
// STT PREFETCH — спекулятивный ранний STT
// ============================================
// Renderer стреляет транскрипцией на ~400 мс тишины ВНУТРИ сегмента, не дожидаясь
// redemption-хвоста VAD (~1.4 с): round-trip STT (~1.2 с)
// прячется ПОД хвост, и к моменту onSpeechEnd транскрипт уже готов или почти готов —
// старт хода быстрее на ~1 с. Речь возобновилась — renderer отменяет запрос (abort),
// хвост тишины сегмента при этом никуда не девается: терпеливость VAD не трогаем.
// Финальная реплика приходит в handleUtterance с prefetchId и забирает промис отсюда
// (consumeSttPrefetch) вместо нового STT-вызова.
//
// Ошибки спекуляции ТИХИЕ: модалку ошибок пайплайна поднимает только финальный путь
// (handleUtterance на отказ промиса делает обычный transcribe — заодно это и ретрай).
// Предохранители: кап параллельных записей (вытеснение старейшей) и TTL — если
// commit/cancel так и не пришёл (renderer умер между выстрелом и концом сегмента),
// запись с летящим запросом не живёт вечно.

import { transcribe } from '../ai/stt';

const MAX_ENTRIES = 3;
const TTL_MS = 60_000;

interface PrefetchEntry {
  promise: Promise<string>;
  abort: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

const entries = new Map<string, PrefetchEntry>();

/** Запустить спекулятивную транскрипцию WAV-байтов под ключом id (fire-and-forget). */
export function startSttPrefetch(id: string, wavBytes: Uint8Array): void {
  cancelSttPrefetch(id); // повторно использованный id — заменяем
  while (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    cancelSttPrefetch(oldest);
  }

  const abort = new AbortController();
  const t0 = Date.now();
  const promise = transcribe(wavBytes, undefined, abort.signal);
  // Диагностика + гашение unhandledRejection (промис могут так и не забрать).
  promise.then(
    () => console.log(`[SttPrefetch] ${id} ready in ${Date.now() - t0}ms`),
    (e) => console.log(`[SttPrefetch] ${id} failed after ${Date.now() - t0}ms:`, e?.message ?? e),
  );
  const timer = setTimeout(() => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    entry.abort.abort();
    console.log(`[SttPrefetch] ${id} expired (no commit/cancel received)`);
  }, TTL_MS);
  entries.set(id, { promise, abort, timer });
  console.log(`[SttPrefetch] ${id} fired (${Math.round(wavBytes.byteLength / 1024)}KB)`);
}

/** Отменить все спекуляции (смена профиля: STT-провайдер мог смениться). */
export function cancelAllSttPrefetches(): void {
  for (const id of [...entries.keys()]) cancelSttPrefetch(id);
}

/** Отменить спекуляцию (речь возобновилась / реплика отброшена): abort + забыть. */
export function cancelSttPrefetch(id: string): void {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  clearTimeout(entry.timer);
  entry.abort.abort();
}

/** Забрать промис транскрипта финальной репликой (запись снимается, БЕЗ abort). */
export function consumeSttPrefetch(id: string): Promise<string> | null {
  const entry = entries.get(id);
  if (!entry) return null;
  entries.delete(id);
  clearTimeout(entry.timer);
  return entry.promise;
}
