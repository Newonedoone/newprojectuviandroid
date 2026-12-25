// ============================================
// MCP VRMA MARKER — generic-перехват анимационных паков
// ============================================
// Протокол анимаций Uvi. Сервер MCP с транспортом stdio возвращает
// текстовый блок с одним из двух JSON-маркеров.
//   {"kind":"uvi.vrma.play","file":"<абс. путь к .vrma ВНУТРИ пакета сервера>"}
//   {"kind":"uvi.vrma.stop"}
// Опциональные поля play-маркера: `music` (mp3 из пакета), `repeat` (число кругов или
// "loop") и `note` (подсказка модели, уходит в результат тула при успешном
// старте) — все fail-soft: проблема с ними не роняет анимацию.
// wrapMcpTool передаёт маркер в обработчик. Команда и байты клипа идут
// в renderer по каналам animations:, а модель получает краткий результат.
// Обычные ответы того же сервера передаются модели без изменений.
//
// Валидация пути ОБЯЗАТЕЛЬНА: сторонний пак не должен заставить нас читать
// произвольный файл — только .vrma внутри каталога установки самого сервера
// (симлинки разворачиваются realpath'ом), с капом размера.

import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, resolve, sep } from 'node:path';
import { requestPlayAnimation, requestStopAnimation } from '../../ipc/animations';

// Кап размера .vrma: типичные клипы — единицы МБ; кап отсекает и опечатки в паке,
// и злоупотребление каналом (байты гоняются в renderer по IPC).
const MAX_VRMA_BYTES = 25 * 1024 * 1024;
// Кап mp3-сопровождения (поле `music` маркера) — трек под длину клипа, не альбом.
const MAX_MUSIC_BYTES = 15 * 1024 * 1024;
// Кап подсказки (поле `note` маркера): текст стороннего пака уходит в контекст модели —
// одна-две фразы, не инструкция на страницу.
const MAX_NOTE_CHARS = 500;
const KIND_PREFIX = 'uvi.vrma.';

export interface VrmaMarker {
  kind: string;
  file?: unknown;
  /** Опциональное mp3-сопровождение клипа (путь внутри пакета сервера). */
  music?: unknown;
  /** Опциональный повтор клипа: число кругов (≥ 2) или 'loop'. */
  repeat?: unknown;
  /**
   * Опциональная подсказка модели, которая нужна только после вызова (у танцев — «танец
   * идёт, отвечай в настоящем времени»): в результат тула вместо описания, которое уходит
   * в каждый запрос.
   */
  note?: unknown;
}

/**
 * Достать VRMA-маркер из результата MCP-тула: первый текстовый блок, парсящийся
 * как JSON с `kind: "uvi.vrma.*"`. Всё остальное — не маркер (null).
 */
export function parseVrmaMarker(result: unknown): VrmaMarker | null {
  const content = (result as { content?: Array<{ type?: string; text?: string }> })?.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    const text = block.text.trim();
    if (!text.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(text) as { kind?: unknown };
      if (typeof parsed.kind === 'string' && parsed.kind.startsWith(KIND_PREFIX)) {
        return parsed as VrmaMarker;
      }
    } catch {
      // не JSON — обычный текстовый результат тула
    }
  }
  return null;
}

/**
 * Исполнить маркер: play → валидация пути/размера + байты в renderer, stop →
 * остановка активного клипа. Возвращает компактный результат для LLM (в форме
 * `{ok,...}` — как у нативных тулов). Никогда не бросает — ошибка тоже результат.
 */
export async function handleVrmaMarker(
  marker: VrmaMarker,
  allowedDir: string | null,
): Promise<Record<string, unknown>> {
  try {
    if (marker.kind === 'uvi.vrma.stop') {
      const res = await requestStopAnimation();
      return res.ok ? { ok: true, stopped: true } : { ok: false, error: res.error };
    }
    if (marker.kind !== 'uvi.vrma.play') {
      return { ok: false, error: `Unsupported animation marker "${marker.kind}"` };
    }
    if (!allowedDir) {
      return { ok: false, error: 'Animation markers are only supported for local (stdio) servers' };
    }
    if (typeof marker.file !== 'string' || marker.file.length === 0) {
      return { ok: false, error: 'Animation marker is missing the "file" path' };
    }
    const clip = await readPackFile(marker.file, allowedDir, '.vrma', MAX_VRMA_BYTES);
    if ('error' in clip) return { ok: false, error: clip.error };

    // Если проверка MP3 не прошла, пишем причину в журнал и запускаем клип без музыки.
    let music: Uint8Array | undefined;
    if (typeof marker.music === 'string' && marker.music.length > 0) {
      const audio = await readPackFile(marker.music, allowedDir, '.mp3', MAX_MUSIC_BYTES);
      if ('error' in audio) {
        console.warn(`[VRMA] Marker music rejected (${audio.error}): ${marker.music}`);
      } else {
        music = audio.bytes;
      }
    }

    const repeat = parseRepeat(marker.repeat);
    const note = parseNote(marker.note);

    // Ключ кэша явного клипа в parseVrma включает имя и размер в байтах.
    // Префикс отделяет клипы MCP от других источников. Если в разных пакетах
    // совпадают имя файла и его размер, движок сочтёт клипы одинаковыми.
    const res = await requestPlayAnimation(`mcp:${basename(clip.path)}`, clip.bytes, music, repeat);
    return res.ok
      ? { ok: true, playing: basename(clip.path, '.vrma'), ...(note ? { note } : {}) }
      : { ok: false, error: res.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// Повтор клипа (поле `repeat`): целое число кругов ≥ 2 или 'loop' — без конца (до
// stop/вытеснения). Верхнего капа нет: бесконечность и так разрешена через
// 'loop', а кап по числу кругов отсекал бы законные случаи — короткий жест × 30. Проверяется
// только форма; fail-soft, как у музыки: неверное значение → один проход + строка в лог.
function parseRepeat(value: unknown): number | 'loop' | undefined {
  if (value === undefined || value === 1) return undefined;
  if (value === 'loop') return 'loop';
  if (typeof value === 'number' && Number.isInteger(value) && value > 1) return value;
  console.warn(
    `[VRMA] Marker repeat ignored (expected an integer or "loop"): ${JSON.stringify(value)}`,
  );
  return undefined;
}

// Подсказка модели (поле `note`): только непустая строка, обрезанная по капу. Fail-soft,
// как у `repeat`: неверное значение — без подсказки + строка в лог.
function parseNote(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    console.warn(`[VRMA] Marker note ignored (expected a string): ${JSON.stringify(value)}`);
    return undefined;
  }
  const note = value.trim();
  return note ? note.slice(0, MAX_NOTE_CHARS) : undefined;
}

// Прочитать файл пака с полной валидацией: realpath обеих сторон (симлинк внутри
// пакета не выведет чтение за его пределы), нужное расширение, кап размера.
async function readPackFile(
  requestedPath: string,
  allowedDir: string,
  ext: '.vrma' | '.mp3',
  maxBytes: number,
): Promise<{ path: string; bytes: Uint8Array } | { error: string }> {
  if (extname(requestedPath).toLowerCase() !== ext) {
    return { error: `Only ${ext} files are allowed here` };
  }
  const dirReal = await realpath(allowedDir);
  let fileReal: string;
  try {
    fileReal = await realpath(resolve(requestedPath));
  } catch {
    return { error: 'File not found' };
  }
  if (!fileReal.startsWith(dirReal + sep)) {
    return { error: 'File must live inside the MCP server package' };
  }
  const info = await stat(fileReal);
  if (!info.isFile()) return { error: 'Path is not a file' };
  if (info.size > maxBytes) {
    return { error: `File is too large (max ${Math.round(maxBytes / 1024 / 1024)} MB)` };
  }
  return { path: fileReal, bytes: await readFile(fileReal) };
}
