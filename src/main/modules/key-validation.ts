// ============================================
// MODULES — проверка API-ключа провайдера
// ============================================
// Живая проверка ключа для мастера настройки (онбординга). Отдельная от трубы
// подсказок (model-catalog.ts) намеренно: та ГЛОТАЕТ сетевые ошибки (подсказки —
// опциональное удобство), а мастеру нужен честный вердикт с различением «ключ
// отвергнут провайдером» и «сеть недоступна». Каталог OpenRouter вдобавок
// публичный — ключ им не проверить в принципе.
//
// Поддержаны только kind'ы рекомендуемого сетапа; расширять по мере надобности.
//  - elevenlabs: GET /v1/voices (xi-api-key). НЕ /v1/user: ключи ElevenLabs
//    бывают scoped — без права user_read тот отвечает 401 на полностью рабочий
//    ключ. Право на /v1/voices мастеру
//    нужно в любом случае — шаг Voice читает библиотеку голосов этим же ключом;
//    ⚠️ Ограниченный ключ (переключатель «Restrict Key» в кабинете ElevenLabs
//    ВКЛЮЧЁН по умолчанию, все функции — «No Access») отвечает не
//    `invalid_api_key`, а `missing_permissions` — различаем его отдельной
//    причиной `restricted`, чтобы мастер не говорил «ключ отвергнут» про рабочий
//    ключ. Ловится, только если закрыт доступ к голосам: ключ с
//    открытыми голосами, но закрытым синтезом, пройдёт проверку и упадёт на ходе;
//  - openrouter: GET /api/v1/key (Bearer) — метаданные ключа.
//  - gemini: GET нативного /v1beta/models (x-goog-api-key). ⚠️ Неверный ключ —
//    НЕ 401, а 400 с reason API_KEY_INVALID в теле; прочие 400 (например,
//    гео-фильтр «User location is not supported») о ключе не говорят;
//  - ollama-cloud: POST ollama.com/api/me (Bearer) — профиль аккаунта; неверный
//    ключ → 401 «invalid credentials». /v1/models и /api/tags ПУБЛИЧНЫ — ключ ими
//    не проверить (GET /api/me → 405);
//  - alibaba: GET compatible-mode /models (Bearer) → 401 invalid_api_key.

import { net } from 'electron';
import {
  ALIBABA_BASE_URL,
  ELEVENLABS_BASE_URL,
  GEMINI_NATIVE_BASE_URL,
  OLLAMA_CLOUD_BASE_URL,
  OPENROUTER_BASE_URL,
} from './types';

const VALIDATABLE_KEY_KINDS = [
  'elevenlabs',
  'openrouter',
  'gemini',
  'ollama-cloud',
  'alibaba',
] as const;

/** kind'ы, чей ключ умеет проверять мастер настройки. */
export type ValidatableKeyKind = (typeof VALIDATABLE_KEY_KINDS)[number];

export function isValidatableKeyKind(x: unknown): x is ValidatableKeyKind {
  return typeof x === 'string' && (VALIDATABLE_KEY_KINDS as readonly string[]).includes(x);
}

/** Вердикт проверки: ok либо причина отказа (различаем для честного текста в UI). */
export interface KeyValidationResult {
  ok: boolean;
  reason?: 'unauthorized' | 'unreachable' | 'restricted';
}

interface ValidationTarget {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
}

function targetFor(kind: ValidatableKeyKind, key: string): ValidationTarget {
  const bearer = { Authorization: `Bearer ${key}` };
  switch (kind) {
    case 'elevenlabs':
      return {
        url: `${ELEVENLABS_BASE_URL}/v1/voices`,
        method: 'GET',
        headers: { 'xi-api-key': key },
      };
    case 'openrouter':
      return { url: `${OPENROUTER_BASE_URL}/key`, method: 'GET', headers: bearer };
    case 'gemini':
      return {
        url: `${GEMINI_NATIVE_BASE_URL}/models`,
        method: 'GET',
        headers: { 'x-goog-api-key': key },
      };
    case 'ollama-cloud':
      // /api/me живёт на корне ollama.com, не под OpenAI-совместимым /v1.
      return {
        url: `${new URL(OLLAMA_CLOUD_BASE_URL).origin}/api/me`,
        method: 'POST',
        headers: bearer,
      };
    case 'alibaba':
      return { url: `${ALIBABA_BASE_URL}/models`, method: 'GET', headers: bearer };
  }
}

export async function validateProviderKey(
  kind: ValidatableKeyKind,
  apiKey: string,
): Promise<KeyValidationResult> {
  const key = apiKey.trim();
  if (key === '') return { ok: false, reason: 'unauthorized' };
  const target = targetFor(kind, key);
  try {
    const res = await net.fetch(target.url, { method: target.method, headers: target.headers });
    if (res.ok) return { ok: true };
    // 401/403 — провайдер узнал запрос и отверг ключ; остальное (5xx, прокси,
    // капча CDN) не говорит о ключе ничего — честно репортим «недоступно».
    if (res.status === 401 || res.status === 403) {
      // ElevenLabs: рабочий, но ограниченный ключ (см. шапку) — отдельная причина.
      if (kind === 'elevenlabs') {
        const body = await res.text().catch(() => '');
        if (body.includes('missing_permissions')) return { ok: false, reason: 'restricted' };
      }
      return { ok: false, reason: 'unauthorized' };
    }
    // Gemini отвергает ключ кодом 400 — отличаем по reason в теле (см. шапку).
    if (kind === 'gemini' && res.status === 400) {
      const body = await res.text().catch(() => '');
      if (body.includes('API_KEY_INVALID')) return { ok: false, reason: 'unauthorized' };
    }
    return { ok: false, reason: 'unreachable' };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}
