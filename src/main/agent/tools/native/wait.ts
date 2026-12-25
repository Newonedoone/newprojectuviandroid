// ============================================
// NATIVE TOOL — wait
// ============================================
// Утилитарная пауза внутри хода: подождать N секунд и вернуться. Нужна сценариям вида
// «открыл страницу/приложение → подождал загрузку → действую дальше» (прецедент —
// навык Spotify: веб-плеер регистрируется как устройство за несколько секунд).
// Сценарную логику (сколько ждать, что проверять после, ждать ли ещё) тул НЕ несёт —
// она пишется в навыках; описание намеренно в одну строку.
//
// Лимит MAX_SECONDS: пока идёт пауза, ход не закончен — ввод, переключение сессий и
// очередь мессенджеров/API ждут. Больше лимита — ошибка валидации схемы, модель видит её
// и не считает, что прождала. Лимит ниже дефолтного таймаута тула
// (CFG.tools.executeTimeoutMs = 45 с) и детектора простоя хода (turnStallTimeoutMs =
// 120 с) — поднимая его выше 45 с, задать тулу свой timeoutMs. Число 30 зеркалится в
// описании тула на странице Settings → Tools (settings:tools.items.wait, 9 локалей).
//
// Отмена хода и таймаут прерывают паузу через ctx.signal. В режиме balanced
// пауза выполняется без подтверждения. Без voice_note модель не тратит
// дополнительные токены на описание озвучки ожидания.

import { z } from 'zod';
import { defineTool } from '../registry';

const MAX_SECONDS = 30;

export const waitTool = defineTool({
  name: 'wait',
  description: 'Pause for the given number of seconds, then return.',
  inputSchema: z.object({
    seconds: z
      .number()
      .min(1)
      .max(MAX_SECONDS)
      .describe(`How many seconds to wait (1–${MAX_SECONDS}).`),
  }),
  risk: 'safe',
  speakLabel: 'Waiting',
  execute: async ({ seconds }, { signal }) => {
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('aborted'));
        return;
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, seconds * 1000);
      function onAbort(): void {
        clearTimeout(timer);
        reject(new Error('aborted'));
      }
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return { ok: true, waited: seconds };
  },
});
