// ============================================
// NATIVE TOOLS — enroll_speaker / forget_speaker
// ============================================
// Регистрация голоса по имени. Образец последней голосовой реплики хранится
// в памяти модуля src/main/speakers/.
// Здесь определены инструменты для работы с ним.
//
// Риск обоих — `safe`: запись/удаление строки в НАШЕЙ локальной галерее
// (workspace/speakers.json), как remember/recall с MEMORY.md — не сеть/ФС/exec.
// При balanced-политике энроллмент проходит без окна подтверждения — регистрация
// голосом остаётся бесшовной («скажи пару фраз» → готово).
//
// ВАЖНО в описании enroll: инструмент привязывает голос ПОСЛЕДНЕЙ голосовой реплики.
// Правило «зови только после реплики самого человека» продублировано и в описании
// тула, и в промпт-сегменте speakerEnroll (agent/config.ts) — иначе модель может
// привязать голос владельца к имени друга («Юви, запомни Макса» — говорил-то владелец).

import { z } from 'zod';
import { defineTool } from '../registry';
import { enrollLastVoice, forgetVoice } from '../../../speakers';

export const enrollSpeakerTool = defineTool({
  name: 'enroll_speaker',
  description:
    "Remember a person's voice: binds the voice of the MOST RECENT voice heard live through the microphone to their name, so you can recognize who is speaking later. Works only for live microphone speech — NOT for voice messages received via messengers (Telegram/Discord). Call it ONLY right after the named person themselves has spoken (they introduced themselves, or you asked them to say a few words and they just did) — never when someone else spoke last. Calling it again for the same name with a fresh voice sample improves recognition.",
  inputSchema: z.object({
    name: z
      .string()
      .min(1)
      .describe('The name of the person whose voice was in the last voice message, e.g. "Max".'),
  }),
  risk: 'safe',
  capability: 'speaker',
  speakLabel: 'Remembering a voice',
  execute: ({ name }) => enrollLastVoice(name),
});

export const forgetSpeakerTool = defineTool({
  name: 'forget_speaker',
  description:
    "Forget a saved voice by name: the person will no longer be recognized when speaking. Use when asked to forget or remove someone's voice.",
  inputSchema: z.object({
    name: z.string().min(1).describe('The saved name to remove, e.g. "Max".'),
  }),
  risk: 'safe',
  capability: 'speaker',
  speakLabel: 'Forgetting a voice',
  execute: ({ name }) => forgetVoice(name),
});
