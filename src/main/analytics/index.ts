import { app, net } from 'electron';
import { randomUUID } from 'node:crypto';
import { release } from 'node:os';
import { store, DEFAULT_ANALYTICS_ENABLED } from '../store';

// URL содержит api_secret. Не пишем в лог адрес и исходную ошибку запроса.
const ga4 = __UVI_GA4__;
const GA4_ENDPOINT = 'https://www.google-analytics.com/mp/collect';
const GA4_TIMEOUT_MS = 10_000;

// Один запуск Uvi — одна сессия GA4.
const GA4_SESSION_ID = String(Math.floor(Date.now() / 1000));

const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

// GA4 резервирует имена app_install, app_open и session_start.
type AnalyticsEvent = 'app_installed' | 'app_started' | 'analytics_enabled' | 'analytics_disabled';

let sentAt: number[] = [];

/** Без GA4 возвращаем null, чтобы отключить переключатель в UI «Settings → Privacy». */
export function getAnalyticsEnabled(): boolean | null {
  if (!ga4) return null;
  return store.get('analyticsEnabled') ?? DEFAULT_ANALYTICS_ENABLED;
}

function ensureInstallId(): { id: string; created: boolean } {
  const existing = store.get('analyticsInstallId');
  if (existing) return { id: existing, created: false };
  const id = randomUUID();
  store.set('analyticsInstallId', id);
  return { id, created: true };
}

// GA4 может вернуть 204 даже при ошибке в данных. Формат проверяют через /debug/mp/collect.
function sendToGa4(clientId: string, event: AnalyticsEvent): void {
  if (!ga4 || !rateLimitAllows()) return;
  const query = new URLSearchParams({
    measurement_id: ga4.measurementId,
    api_secret: ga4.apiSecret,
  });
  const params: Record<string, string | number> = {
    app_version: app.getVersion(),
    os: process.platform,
    os_version: release(),
    arch: process.arch,
    locale: app.getLocale(),
    // Оба поля нужны для отчёта Realtime.
    session_id: GA4_SESSION_ID,
    engagement_time_msec: 1,
  };
  if (!app.isPackaged) params.debug_mode = 1;

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), GA4_TIMEOUT_MS);
  net
    .fetch(`${GA4_ENDPOINT}?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        non_personalized_ads: true,
        events: [{ name: event, params }],
      }),
      signal: abort.signal,
    })
    .then((res) => {
      if (!res.ok) console.warn(`[analytics] ga4: unexpected status ${res.status}`);
    })
    .catch(() => console.warn('[analytics] ga4: failed to send event'))
    .finally(() => clearTimeout(timer));
}

function rateLimitAllows(): boolean {
  const now = Date.now();
  sentAt = sentAt.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (sentAt.length >= RATE_LIMIT_MAX) return false;
  sentAt.push(now);
  return true;
}

function track(event: Exclude<AnalyticsEvent, 'app_installed'>): void {
  if (!getAnalyticsEnabled()) return;
  if (!app.isPackaged && process.env.UVI_ANALYTICS_DEV !== '1') return;

  // Если создать ID до проверки dev, первый запуск релиза пропустит app_installed.
  const { id, created } = ensureInstallId();
  if (created && event !== 'analytics_disabled') sendToGa4(id, 'app_installed');
  sendToGa4(id, event);
}

export function initAnalytics(): void {
  track('app_started');
}

export function setAnalyticsEnabled(enabled: boolean): void {
  const current = getAnalyticsEnabled();
  if (current === null || current === enabled) return;

  // Оба события отправляем, пока настройка включена.
  if (!enabled) track('analytics_disabled');
  store.set('analyticsEnabled', enabled);
  if (enabled) track('analytics_enabled');
}
