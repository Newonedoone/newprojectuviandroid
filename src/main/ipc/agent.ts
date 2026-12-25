import { app, BrowserWindow, dialog, ipcMain, type WebContents } from 'electron';
import type { SpeechMessage } from '../../preload/speech-audio';
import { resetLipSync } from './lipsync';
import { resetOpenAni } from './openani';
import { speechFeed } from '../speech/feed';
import { getMainWindow } from '../window';
import { bindInteractionReceiver, sendSpeechPosition, silenceCompanionGesture } from './companion';
import { store } from '../store';
import { promises as fsp } from 'node:fs';
import { Orchestrator, type TurnEvent, type UtteranceMeta } from '../agent/orchestrator';
import {
  registerPendingAttachment,
  discardPendingAttachment,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type ChatAttachmentMeta,
} from '../agent/attachments';
import {
  enqueueApprovalRequest,
  closeApprovalWindow,
  setApprovalDecisionHandler,
} from './approval';
import { setTaskDeliveryHandler, deliverOverdueTasks } from '../scheduler';
import {
  setIncomingTurnRouter,
  setAgentReadyWaiter,
  setVisionProbe,
  setToolProbe,
} from '../agent/incoming';
import { startSttPrefetch, cancelSttPrefetch } from '../agent/stt-prefetch';
import { warmupProviderConnections } from '../ai/warmup';

// IPC агентского оркестратора (домен `agent:` команды / `agent:event` события).
// Мозг (Orchestrator) живёт в main; renderer-клиент (окно Home) шлёт команды и
// подписывается на события одного хода. Один инстанс на приложение (как и был
// один System2 в renderer). Окно-компаньон мозг не запускает — оно рендерится по
// аудио-кадрам от Home (домен `companion:`), это не трогаем.
//
// Привязка к окну: клиент вызывает `agent:attach` (event.sender запоминается);
// все события хода уходят туда. На разрушение webContents — отвязка.

let orchestrator: Orchestrator | null = null;
let clientWebContents: WebContents | null = null;

// Отправка события хода привязанному клиенту (если он жив).
function emit(event: TurnEvent): void {
  if (event.type === 'status' && event.phase !== 'idle') silenceCompanionGesture();
  // Подтверждение инструмента уходит НЕ в Home, а в отдельное окно approval (видно
  // и в режиме компаньона, когда Home свёрнут). В Home это событие не шлём.
  if (event.type === 'toolApproval') {
    enqueueApprovalRequest({
      id: event.id,
      name: event.name,
      label: event.label,
      args: event.args,
      risk: event.risk,
    });
    return;
  }
  // Конец хода (idle) — подстраховка: закрыть окно approval, если вдруг осталось
  // (штатно оно закрывается по решению/отмене раньше).
  if (event.type === 'status' && event.phase === 'idle') {
    closeApprovalWindow();
  }
  if (clientWebContents && !clientWebContents.isDestroyed()) {
    sendTurnEvent(clientWebContents, event);
  }
}

// Сначала доставляем звук в Home, без ожидания анализа или IPC-ответа.
function sendTurnEvent(client: WebContents, event: TurnEvent): void {
  if (event.type === 'audioChunk' && speechFeed.wants(event.chunk)) {
    event.chunk.analyze = true;
  }
  client.send('agent:event', event);
  if (speechFeed.enabled) {
    try {
      if (event.type === 'audioChunk') speechFeed.sent(event.chunk);
      if (event.type === 'speechCancel') cancelAnalysis();
      if (event.type === 'speechEnd') speechFeed.synthesized(event.turnId);
    } catch {
      speechFeed.cancel();
    }
  }
}

function cancelAnalysis(): void {
  speechFeed.cancel();
  sendSpeechPosition(null);
}

function getOrchestrator(): Orchestrator {
  if (!orchestrator) orchestrator = new Orchestrator(emit);
  return orchestrator;
}

/**
 * Появился активный TTS — авто-снятие Mute («настроил голос ⇒
 * голос заработал»). Зовётся из ipc/modules.ts на переходе доступности TTS в
 * 'active'; оркестратор персистит и рассылает событие `muted` клиенту.
 */
export function notifyTtsActivated(): void {
  getOrchestrator().autoUnmuteOnTtsActivated();
}

/** Агент в простое — профиль можно сменить (ipc/profiles.ts). */
export function isAgentIdle(): boolean {
  return getOrchestrator().isIdle();
}

/** Перевести агента на только что активированный профиль. */
export function switchAgentProfile(): Promise<void> {
  speechFeed.cancel();
  return getOrchestrator().switchProfile();
}

// Валидация тега источника захвата (wake word). Неизвестное/отсутствующее
// значение = «явный жест» (не гейтится): баг тегирования не должен молча заглушить
// PTT/one-shot — молчащий агент хуже лишнего ответа.
function parseUtteranceMeta(meta: unknown): UtteranceMeta | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const { source, prefetchId } = meta as Record<string, unknown>;
  if (source !== 'always' && source !== 'ptt' && source !== 'oneshot') return undefined;
  // prefetchId — только непустая строка разумной длины; мусор молча
  // отбрасываем, реплика тогда идёт обычным transcribe-путём.
  if (typeof prefetchId === 'string' && prefetchId.length > 0 && prefetchId.length <= 64) {
    return { source, prefetchId };
  }
  return { source };
}

export function registerAgentHandlers(): void {
  const agent = getOrchestrator();
  const activeInputs = new Set<string>();
  let attached = false;
  bindInteractionReceiver({
    available: () =>
      attached &&
      !activeInputs.size &&
      !!clientWebContents &&
      clientWebContents === getMainWindow()?.webContents &&
      !clientWebContents.isDestroyed() &&
      !clientWebContents.isLoadingMainFrame() &&
      agent.canReact(),
    react: (target) => agent.react(target, store.get('uiLanguage') ?? app.getLocale()),
    cancel: () => agent.cancelInteraction(),
  });
  ipcMain.on('agent:input', (event, kind: unknown, active: unknown) => {
    if (
      event.sender !== clientWebContents ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof kind !== 'string' ||
      typeof active !== 'boolean' ||
      !['voice', 'home', 'chat', 'draft', 'chatDraft', 'session'].includes(kind)
    )
      return;
    if (active) {
      activeInputs.add(kind);
      silenceCompanionGesture();
      if (kind === 'voice') agent.cancelInteraction();
    } else activeInputs.delete(kind);
  });

  // Решение из окна approval резолвит ожидающий execute в оркестраторе
  // (`allow-always` дополнительно пишет в allowlist — внутри approveTool).
  setApprovalDecisionHandler((id, decision) => agent.approveTool(id, decision));

  // Доставка сработавшей задачи планировщика: только если окно Home
  // подключено (иначе звук некому играть) — планировщик повторит позже.
  setTaskDeliveryHandler((req) => {
    if (!clientWebContents || clientWebContents.isDestroyed()) return false;
    return agent.deliverScheduled(req);
  });

  // Пробник «окно Home подключено» (можно ли озвучивать): оркестратор зовёт его В МОМЕНТ старта
  // хода — watcher-ход мог долго ждать в очереди, окно за это время могло закрыться.
  agent.setVoicedProbe(() => !!clientWebContents && !clientWebContents.isDestroyed());

  // Для мессенджеров и API оркестратор ждёт простоя и пишет историю из main.
  // Доставку ответа выполняет источник запроса.
  setIncomingTurnRouter((req) => agent.handleIncomingMessage(req));

  // Ожидание простоя для очереди вотчера: дренаж только когда нет хода и паузы —
  // локальный голос приоритетнее фоновой переписки.
  setAgentReadyWaiter(() => agent.waitUntilReady());

  // Проба зрения для вотчера: качать ли фото входящего (мультимодальна ли активная LLM).
  setVisionProbe(() => agent.visionAvailable());
  // Проба доступности тула: вотчер и API-сервер упоминают send_file в директиве
  // доставки, только если он доступен в ходе.
  setToolProbe((name) => agent.isToolAvailable(name));

  // Подписка окна-клиента на события хода. Пересылаем снапшот текущего состояния
  // (providers/status), т.к. события до attach клиент пропустил.
  ipcMain.handle('agent:attach', (event) => {
    if (
      event.sender !== getMainWindow()?.webContents ||
      event.senderFrame !== event.sender.mainFrame
    )
      return;
    activeInputs.clear();
    agent.cancelInteraction();
    speechFeed.cancel();
    // Перезагрузка окна (смена профиля) снова зовёт attach с тем же webContents —
    // подписку на его разрушение вешаем только на новое окно, иначе слушатели копятся.
    if (clientWebContents !== event.sender) {
      clientWebContents = event.sender;
      const disconnect = (): void => {
        if (clientWebContents === event.sender) {
          attached = false;
          silenceCompanionGesture();
          agent.cancelInteraction();
        }
      };
      event.sender.on('did-start-loading', disconnect);
      event.sender.on('render-process-gone', disconnect);
      event.sender.once('destroyed', () => {
        if (clientWebContents === event.sender) {
          clientWebContents = null;
          agent.cancelInteraction();
          resetLipSync();
          if (__UVI_OPENANI__) resetOpenAni();
          speechFeed.cancel();
        }
      });
    }
    attached = true;
    agent.emitSnapshot();
    // Окно Home подключилось — сразу догоняем просроченные ОДИНОЧНЫЕ задачи
    // (пропущенные, пока приложение было закрыто) сводкой по titles, не дожидаясь
    // поллинга. Если агент в этот момент занят/без LLM — внутри сработает 20с-ретрай.
    deliverOverdueTasks();
  });

  ipcMain.handle('agent:sendText', (_e, text: unknown, attachmentIds: unknown) => {
    if (typeof text !== 'string') return Promise.reject(new Error('text must be a string'));
    // Вложения: опциональный массив id из стэша выбора. Мусор/сверх
    // капа — отказ на границе (renderer шлёт только то, что вернул pickAttachments).
    let ids: string[] | undefined;
    if (attachmentIds !== undefined && attachmentIds !== null) {
      if (
        !Array.isArray(attachmentIds) ||
        attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE ||
        attachmentIds.some((x) => typeof x !== 'string' || !x || x.length > 64)
      ) {
        return Promise.reject(new Error('attachmentIds must be an array of attachment ids'));
      }
      ids = attachmentIds as string[];
    }
    return agent.sendText(text, ids);
  });

  // Выбор файлов-вложений чат-реплики: системный диалог В MAIN
  // (прецедент mcp:pickTarball/settings:pickDirectory) — путь не покидает main,
  // renderer получает только opaque-id + имя/размер для чипов; отправка передаёт
  // id обратно. Без фильтров расширений: прикрепить можно любой файл —
  // «не умею читать такое» модель скажет сама (вежливые пометки processChatAttachments).
  ipcMain.handle('agent:pickAttachments', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const opts: Electron.OpenDialogOptions = { properties: ['openFile', 'multiSelections'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled) return [];
    const metas: ChatAttachmentMeta[] = [];
    for (const p of res.filePaths.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
      try {
        const st = await fsp.stat(p);
        if (!st.isFile()) continue; // папки/спецфайлы в реплику не идут
        metas.push(registerPendingAttachment(p, st.size));
      } catch (e) {
        console.warn('[Agent] pickAttachments: stat failed for picked file:', e);
      }
    }
    return metas;
  });

  // Крестик на чипе вложения — убрать запись из стэша выбора.
  ipcMain.handle('agent:discardAttachment', (_e, id: unknown) => {
    if (typeof id === 'string') discardPendingAttachment(id);
  });

  ipcMain.handle('agent:utterance', (_e, wavBytes: unknown, meta: unknown) => {
    const bytes =
      wavBytes instanceof Uint8Array
        ? wavBytes
        : wavBytes instanceof ArrayBuffer
          ? new Uint8Array(wavBytes)
          : null;
    if (!bytes) return Promise.reject(new Error('Expected audio bytes (Uint8Array)'));
    return agent.handleUtterance(bytes, parseUtteranceMeta(meta));
  });

  // Спекулятивный ранний STT: renderer стреляет транскрипцией на
  // паузе внутри сегмента; финальная реплика заберёт промис по prefetchId в meta
  // `agent:utterance`. Оба канала — send (fire-and-forget, ответ не нужен).
  ipcMain.on('agent:sttPrefetch', (_e, id: unknown, wavBytes: unknown) => {
    const bytes =
      wavBytes instanceof Uint8Array
        ? wavBytes
        : wavBytes instanceof ArrayBuffer
          ? new Uint8Array(wavBytes)
          : null;
    if (typeof id !== 'string' || !id || id.length > 64 || !bytes) return;
    startSttPrefetch(id, bytes);
  });

  ipcMain.on('agent:sttPrefetchCancel', (_e, id: unknown) => {
    if (typeof id !== 'string') return;
    cancelSttPrefetch(id);
  });

  // Прогрев соединений к активным провайдерам: renderer дёргает
  // на начале захвата речи (ALWAYS-онсет / PTT-нажатие / one-shot) — к моменту
  // запросов пайплайна TLS уже тёплый. Троттлинг per-origin внутри.
  ipcMain.on('agent:warmup', () => warmupProviderConnections('speech-start'));

  ipcMain.handle('agent:setMuted', (_e, muted: unknown) => {
    if (muted) silenceCompanionGesture();
    agent.setMuted(!!muted);
  });

  ipcMain.handle('agent:setSuspended', (_e, suspended: unknown) => {
    if (suspended) silenceCompanionGesture();
    agent.setSuspended(!!suspended);
  });

  ipcMain.handle('agent:loadSession', (_e, id: unknown) => {
    silenceCompanionGesture();
    if (typeof id !== 'string') return Promise.reject(new Error('session id must be a string'));
    return agent.loadSession(id);
  });

  // Синк currentSessionId из renderer (владелец id — он): main держит зеркало для персиста
  // watcher-ходов. null = сессии нет (сброс/удаление активной).
  ipcMain.handle('agent:setSessionId', (_e, id: unknown) => {
    agent.setSessionId(typeof id === 'string' && id ? id : null);
  });

  ipcMain.handle('agent:reset', () => {
    silenceCompanionGesture();
    agent.reset();
  });

  // Ручное сжатие из DevTools через window.electronAgent.compact().
  // Вызов compact_conversation во время диалога откладывает сжатие до конца хода.
  ipcMain.handle('agent:compact', () => agent.compact());

  // Отмена текущего хода (Stop / barge-in). send, не invoke — мгновенно, без ответа
  // (renderer уже сбросил воспроизведение локально для отзывчивости). Заодно гасим
  // окно approval, если оно открыто (оркестратор отклонит висящие подтверждения).
  ipcMain.on('agent:cancel', () => {
    agent.cancel();
    if (speechFeed.enabled) cancelAnalysis();
    closeApprovalWindow();
  });

  ipcMain.on('agent:speechAudio', ({ sender, senderFrame }, msg: SpeechMessage) => {
    if (
      !speechFeed.enabled ||
      sender !== getMainWindow()?.webContents ||
      sender !== clientWebContents ||
      senderFrame !== sender.mainFrame
    )
      return;
    const position = speechFeed.receive(msg);
    if (position) sendSpeechPosition(position);
  });

  ipcMain.handle('agent:refreshContext', () => agent.refreshContext());

  ipcMain.handle('agent:refreshProviders', () => agent.refreshProviders());

  // Подтверждение опустошения очереди воспроизведения (renderer → main). send,
  // не invoke — ответ не нужен.
  ipcMain.on('agent:playbackDone', (_e, turnId: unknown) => {
    if (typeof turnId === 'number') agent.onPlaybackDone(turnId);
  });
}
