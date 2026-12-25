// ============================================
// DEBUG TOOL — debug_wait (ДИАГНОСТИЧЕСКИЙ, НЕ ПОДКЛЮЧЁН)
// ============================================
// ВАЖНО: это отладочный инструмент-образец. Он НЕ зарегистрирован в реестре
// (нет вызова registerTool(debugWaitTool) в native/index.ts) → агент его НЕ видит
// и вызвать не может. Оставлен в репозитории как готовый шаблон для диагностики
// устойчивости исполнения инструментов. Чтобы временно включить —
// добавить registerTool(debugWaitTool) в native/index.ts; после проверки убрать.
//
// Зачем нужен: open_url мгновенный и не воспроизводит зависание. Этот «долгожитель»
// спит заданное число секунд и покрывает три сценария проверки:
//
//   1) ТАЙМАУТ: seconds > executeTimeoutMs (по умолчанию 30s) → executeWithGuards
//      вернёт модели { ok:false, error:'timeout' }, цикл продолжится, агент договорит.
//   2) STOP/ОТМЕНА посреди инструмента (Stop / barge-in / PTT): при respectSignal:true
//      (дефолт) слушает ctx.signal и прерывается мгновенно → агент уходит в idle.
//   3) WATCHDOG фазы хода: при respectSignal:false инструмент игнорирует сигнал
//      (имитация «непослушного» инструмента). Чтобы проверить именно watchdog (а не
//      per-tool таймаут), временно подними executeTimeoutMs выше turnStallTimeoutMs
//      (напр. executeTimeoutMs:200_000 при turnStallTimeoutMs:90_000) и попроси
//      «wait 150 seconds and ignore the signal» — через ~90с watchdog форсит cancel,
//      busy разблокируется даже на инструменте, не слушающем сигнал.
//
// risk: safe — при дефолтной политике balanced выполнялся бы БЕЗ окна подтверждения,
// чтобы не мешать замеру тайминга.

import { z } from 'zod';
import { defineTool } from '../registry';

export const debugWaitTool = defineTool({
  name: 'debug_wait',
  description:
    'DEBUG: wait for the given number of seconds, then return. Use this when the user explicitly asks to test waiting, a long task, a delay, or a timeout.',
  inputSchema: z.object({
    seconds: z.number().min(1).max(600).describe('How many seconds to wait.'),
    respectSignal: z
      .boolean()
      .optional()
      .describe('If false, ignore the abort signal (simulate a misbehaving tool). Default true.'),
  }),
  risk: 'safe',
  speakLabel: 'Waiting',
  execute: async ({ seconds, respectSignal = true }, { signal }) => {
    const ms = seconds * 1000;
    console.log(`[Agent][tool] debug_wait start: ${seconds}s, respectSignal=${respectSignal}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (respectSignal) {
        // Прервать сон мгновенно при отмене хода / per-tool таймауте.
        if (signal.aborted) {
          clearTimeout(timer);
          reject(new Error('aborted'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          },
          { once: true },
        );
      }
    });
    console.log(`[Agent][tool] debug_wait done: ${seconds}s`);
    return { ok: true, waited: seconds };
  },
});
