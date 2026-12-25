// ============================================
// IPC: домен `animations:` — доставка VRMA-клипов в рендер
// ============================================
// Движок аватара живёт в renderer (Home ИЛИ окно-компаньон), а команда «проиграй
// анимацию» рождается в main при обработке маркера MCP. Канал:
// push `animations:play|stop` шлётся ВСЕМ подписанным окнам (broadcast — main не
// знает, где сейчас живёт движок), каждое окно отвечает `animations:ack` со своим
// статусом, и первый положительный резолвит запрос (паттерн подтверждения — по
// образцу speechEnd/playbackDone оркестратора). Событие сознательно НЕ идёт через
// `agent:event`: окно-компаньон к нему не подключено (инертный AgentClient).
//
// Подписка окон явная (`animations:attach` из renderer-клиента
// `lib/animation-client.ts`): broadcast только тем, кто реально умеет ответить —
// иначе всякое служебное окно (approval) молчало бы до таймаута.

import { ipcMain, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';

/** Статусы ответа окна на play/stop (см. renderer `lib/animation-client.ts`). */
export type AnimationAckStatus =
  | 'playing' // клип успешно стартовал в этом окне
  | 'hidden' // движок в окне отсутствует/на паузе (аватар не виден)
  | 'error' // движок есть, но клип не запустился (парсинг/модель не готова)
  | 'stopped' // stop: активный клип остановлен
  | 'none'; // stop: в этом окне нечего останавливать

/** Итог запроса для вызывающего (нативный тул / MCP-перехват). */
export interface AnimationRequestResult {
  ok: boolean;
  /** Человекочитаемая причина отказа (уходит в LLM как результат тула). */
  error?: string;
}

interface AckPayload {
  requestId: string;
  status: AnimationAckStatus;
  error?: string;
}

interface PendingRequest {
  /** Статус, который считается успехом (play → 'playing', stop → 'stopped'). */
  positive: AnimationAckStatus;
  /** id окон (webContents.id), от которых ещё ждём ответ. */
  waitingFor: Set<number>;
  /** Первая ошибка из ack'ов — самая информативная причина для LLM. */
  firstError: string | null;
  /** Текст отказа, когда все окна ответили нейтрально ('hidden'/'none'). */
  noneError: string;
  timer: NodeJS.Timeout;
  resolve: (result: AnimationRequestResult) => void;
}

// Ответ обязан прийти быстро: renderer парсит .vrma (первый раз ~сотни мс) и
// стартует клип; всё дольше — зависшее/неотвечающее окно.
const ACK_TIMEOUT_MS = 4000;

const subscribers = new Set<WebContents>();
const pending = new Map<string, PendingRequest>();

function liveSubscribers(): WebContents[] {
  for (const wc of subscribers) {
    if (wc.isDestroyed()) subscribers.delete(wc);
  }
  return [...subscribers];
}

// Запрос завершён (успех/все отказались/таймаут) — резолвим и забываем.
function settle(requestId: string, result: AnimationRequestResult): void {
  const req = pending.get(requestId);
  if (!req) return;
  pending.delete(requestId);
  clearTimeout(req.timer);
  req.resolve(result);
}

function handleAck(sender: WebContents, payload: AckPayload): void {
  const req = pending.get(payload.requestId);
  if (!req || !req.waitingFor.has(sender.id)) return;

  if (payload.status === req.positive) {
    settle(payload.requestId, { ok: true });
    return;
  }
  if (payload.status === 'error' && !req.firstError) {
    req.firstError = payload.error ?? 'Playback failed';
  }
  req.waitingFor.delete(sender.id);
  if (req.waitingFor.size === 0) {
    // Все окна ответили отказом: ошибка (если была) информативнее нейтрального текста.
    settle(payload.requestId, { ok: false, error: req.firstError ?? req.noneError });
  }
}

// Broadcast команды подписанным окнам + ожидание первого положительного ack.
function broadcastAndAwait(
  channel: 'animations:play' | 'animations:stop',
  positive: AnimationAckStatus,
  noneError: string,
  payload: Record<string, unknown>,
): Promise<AnimationRequestResult> {
  const targets = liveSubscribers();
  if (targets.length === 0) {
    return Promise.resolve({ ok: false, error: 'The avatar is not visible right now' });
  }

  const requestId = randomUUID();
  return new Promise<AnimationRequestResult>((resolve) => {
    const req: PendingRequest = {
      positive,
      waitingFor: new Set(targets.map((wc) => wc.id)),
      firstError: null,
      noneError,
      timer: setTimeout(() => {
        settle(requestId, {
          ok: false,
          error: pending.get(requestId)?.firstError ?? 'Timed out waiting for the avatar window',
        });
      }, ACK_TIMEOUT_MS),
      resolve,
    };
    pending.set(requestId, req);
    for (const wc of targets) wc.send(channel, { requestId, ...payload });
  });
}

/**
 * Проиграть VRMA-клип на видимом аватаре (Home или компаньон). Байты уходят всем
 * подписанным окнам; играет то, чей движок жив и не на паузе. `name` — ключ кэша
 * распарсенных анимаций в движке (повторный вызов с тем же именем не парсит заново).
 * `music` — опциональные байты mp3-сопровождения (музыка): renderer
 * играет их ПАРАЛЛЕЛЬНО клипу отдельным аудио-трактом (не через audio-bus TTS —
 * иначе липсинк реагировал бы на музыку) и глушит с концом жизни клипа.
 * `repeat` — повтор клипа: число кругов (≥2) или 'loop' — без конца, до
 * stop/вытеснения; нет ⇒ один проход. Валидирует вызывающий (mcp-vrma.ts).
 */
export function requestPlayAnimation(
  name: string,
  bytes: Uint8Array,
  music?: Uint8Array,
  repeat?: number | 'loop',
): Promise<AnimationRequestResult> {
  return broadcastAndAwait('animations:play', 'playing', 'The avatar is not visible right now', {
    name,
    bytes,
    ...(music ? { music } : {}),
    ...(repeat !== undefined ? { repeat } : {}),
  });
}

/** Остановить активный VRMA-клип (плавный фейд-аут), где бы он ни играл. */
export function requestStopAnimation(): Promise<AnimationRequestResult> {
  return broadcastAndAwait('animations:stop', 'stopped', 'No animation is playing right now', {});
}

export function registerAnimationsHandlers(): void {
  // Окно объявляет себя целью для анимаций (renderer-клиент зовёт при первом
  // появлении движка в окне). Отписка автоматическая — по destroyed.
  ipcMain.handle('animations:attach', (event) => {
    subscribers.add(event.sender);
  });

  ipcMain.on('animations:ack', (event, payload: AckPayload) => {
    if (!payload || typeof payload.requestId !== 'string') return;
    handleAck(event.sender, payload);
  });
}
