// ============================================
// API SERVER — жизненный цикл
// ============================================
// Опциональный HTTP-вход к агенту: фича opt-in — выключена (дефолт) ⇒
// сервер не создаётся вовсе, цена нулевая. Включение/выключение/смена порта или LAN из
// Settings → applyApiServerSettings() перезапускает сервер на лету; занятый порт (EADDRINUSE)
// и прочие ошибки listen уходят в статус (таб API показывает), не в краш. Токен server.ts
// читает из store НА КАЖДЫЙ запрос — Regenerate действует без рестарта.
//
// По умолчанию слушаем только 127.0.0.1. При включении LAN слушаем 0.0.0.0.
// Токен и содержимое запросов передаются по HTTP без TLS.

import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { store } from '../store';
import { handleApiRequest } from './server';

/** Дефолтный порт API-сервера (нейтральный, вне популярных дев-портов). */
export const DEFAULT_API_SERVER_PORT = 4820;

export interface ApiServerStatus {
  running: boolean;
  /** Текст последней ошибки старта (EADDRINUSE и т.п.); null — штатно. */
  error: string | null;
}

/** Снимок настроек + живой статус (IPC settings:getApiServer/setApiServer). */
export interface ApiServerSettings {
  enabled: boolean;
  port: number;
  lan: boolean;
  /** Пусто, пока сервер ни разу не включали (токен рождается при первом включении). */
  token: string;
  status: ApiServerStatus;
}

let server: Server | null = null;
let lastError: string | null = null;

export function readApiServerSettings(): ApiServerSettings {
  return {
    enabled: store.get('apiServerEnabled') ?? false,
    port: store.get('apiServerPort') ?? DEFAULT_API_SERVER_PORT,
    lan: store.get('apiServerLan') ?? false,
    token: store.get('apiServerToken') ?? '',
    status: { running: !!server?.listening, error: lastError },
  };
}

/** Выдать токен, если его ещё нет (первое включение); forceNew — перевыпуск (Regenerate). */
export function ensureApiServerToken(forceNew = false): string {
  const existing = store.get('apiServerToken');
  if (existing && !forceNew) return existing;
  const token = randomBytes(32).toString('hex');
  store.set('apiServerToken', token);
  return token;
}

function start(port: number, lan: boolean): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const s = createServer(handleApiRequest);
    s.on('error', (e) => {
      // До listening — ошибка старта (reject ловит applyApiServerSettings); после — рантайм
      // (reject становится no-op). В обоих случаях текст — в статус, сервер считаем мёртвым.
      lastError = e instanceof Error ? e.message : String(e);
      console.error('[ApiServer] server error:', lastError);
      if (server === s) server = null;
      reject(e);
    });
    s.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
      server = s;
      lastError = null;
      console.log(`[ApiServer] listening on ${lan ? '0.0.0.0' : '127.0.0.1'}:${port}`);
      resolve();
    });
  });
}

/**
 * Остановить сервер (нет — no-op). Уже принятые ходы дорабатывают в FIFO server.ts —
 * обещание «принято» дано; новые запросы принимать больше некому. Sync-ходы
 * держат сокет ответа до конца хода, а коллбэк close() ждёт разрыва ВСЕХ соединений — его
 * не ждём дольше короткой паузы (иначе тогл в Settings висел бы до конца хода): слушающий
 * сокет close() закрывает сразу, паузы хватает для безопасного рестарта на том же порту;
 * начатые ходы дорабатывают и отвечают в свои сокеты.
 */
export function stopApiServer(): Promise<void> {
  const s = server;
  server = null;
  if (!s) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    s.close(done); // без активных соединений резолвимся сразу, как раньше
    s.closeIdleConnections(); // keep-alive без запроса в полёте — рвём, они ничего не ждут
    setTimeout(done, 250).unref();
  });
}

/** Применить сохранённые настройки (старт/стоп/рестарт). Ошибки — в статус, не наружу. */
export async function applyApiServerSettings(): Promise<ApiServerStatus> {
  const { enabled, port, lan } = readApiServerSettings();
  await stopApiServer();
  if (enabled) {
    try {
      await start(port, lan);
    } catch {
      // текст уже в lastError (обработчик 'error')
    }
  } else {
    lastError = null;
  }
  return { running: !!server?.listening, error: lastError };
}

/** Старт при запуске приложения (main/index.ts), если включён в настройках. */
export function initApiServer(): void {
  if (store.get('apiServerEnabled')) void applyApiServerSettings();
}
