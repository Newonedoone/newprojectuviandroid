import { useModulesStore } from '@renderer/store/useModulesStore';
import { PROVIDER_KIND_LABELS } from '@renderer/pages/Modules/meta';
import type { ModuleId, ProviderDraft } from '@renderer/pages/Modules/types';

// Модели UI «Recommended» для варианта с отдельными ключами. Распознавание
// и синтез используют один ключ ElevenLabs. Языковую модель берём из
// RECOMMENDED_LLM_OPTIONS по выбранному провайдеру. Голос пользователь
// выбирает сам из тех же подсказок, что в UI «Modules».
export const RECOMMENDED_SETUP = {
  stt: { kind: 'elevenlabs', model: 'scribe_v2' },
  tts: { kind: 'elevenlabs', model: 'eleven_flash_v2_5', format: 'pcm' },
} as const;

/**
 * Ветка Recommended-пути: `separate` — ключ ElevenLabs + LLM на выбор (можно
 * начать бесплатно), `openrouter` — всё одним ключом OpenRouter (нужен баланс). Выбор — на
 * первом шаге мастера; дефолт `separate` — прежний флоу.
 */
export type RecommendedVariant = 'separate' | 'openrouter';

/**
 * В настройке с одним ключом OpenRouter передаём ему также запросы
 * к обеим моделям ElevenLabs. LLM берём из RECOMMENDED_LLM_OPTIONS.
 * Голос — voice_id ElevenLabs: библиотеку аккаунта через OpenRouter не получить, поэтому в
 * подсказках только кураторские премейды (VOICE_PRESETS.elevenlabs) + ручной ввод id.
 */
export const RECOMMENDED_OPENROUTER_SETUP = {
  stt: { kind: 'openrouter', model: 'elevenlabs/scribe-v2', modelName: 'ElevenLabs Scribe v2' },
  tts: {
    kind: 'openrouter',
    model: 'elevenlabs/eleven-flash-v2.5',
    modelName: 'ElevenLabs Flash v2.5',
    format: 'pcm',
  },
} as const;

/**
 * Для Recommended проверяем модели с системным промптом, инструментами
 * и изображением. Пользователь выбирает провайдера, модель подставляет мастер.
 * Пустой начальный выбор позволяет увидеть пометки о бесплатном доступе.
 *  - modelName — человекочитаемое имя для текста описания варианта;
 *  - keyUrl/site — страница создания ключа и её подпись в ссылке.
 */
export const RECOMMENDED_LLM_OPTIONS = [
  {
    kind: 'openrouter',
    model: 'deepseek/deepseek-v4.1-flash-1214',
    modelName: 'DeepSeek-V4.1 Flash 1214',
    keyUrl: 'https://openrouter.ai/settings/keys',
    site: 'openrouter.ai',
  },
  {
    // При прямом подключении 3.1-flash-lite иногда вызывала clipboard_read
    // вместо ответа по картинке. У OpenRouter свой набор моделей.
    kind: 'gemini',
    model: 'gemini-3.5-flash-lite',
    modelName: 'Gemini 3.5 Flash-Lite',
    keyUrl: 'https://aistudio.google.com/apikey',
    site: 'aistudio.google.com',
  },
  {
    // При сравнении через Alibaba эта модель отвечала быстрее qwen3.6-flash.
    kind: 'alibaba',
    model: 'deepseek-v4.1-flash',
    modelName: 'DeepSeek-V4.1 Flash',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/settings/api-key',
    site: 'alibabacloud.com',
  },
] as const;

export type RecommendedLlmOption = (typeof RECOMMENDED_LLM_OPTIONS)[number];
export type RecommendedLlmKind = RecommendedLlmOption['kind'];

/** kind'ы вариантов LLM в курируемом порядке (для селекта шага). */
export const RECOMMENDED_LLM_KINDS: readonly RecommendedLlmKind[] = RECOMMENDED_LLM_OPTIONS.map(
  (o) => o.kind,
);

export function recommendedLlmOption(kind: RecommendedLlmKind): RecommendedLlmOption {
  return RECOMMENDED_LLM_OPTIONS.find((o) => o.kind === kind) ?? RECOMMENDED_LLM_OPTIONS[0];
}

/**
 * Имена-маркеры setup-провайдеров. Инвариант зоны ответственности мастера:
 * повторный прогон ОБНОВЛЯЕТ запись с точным совпадением имени-маркера (это
 * «его» запись) и НИКОГДА не трогает остальные — записи пользователя, включая
 * переименованные им бывшие setup-провайдеры. Маркер — «<бренд kind'а> (Setup)»:
 * у STT/TTS — по ветке («ElevenLabs (Setup)» / «OpenRouter (Setup)»), у LLM — по
 * бренду выбранного варианта (llmSetupName): «OpenRouter (Setup)», «Google Gemini (Setup)»…
 */
function setupName(kind: 'elevenlabs' | RecommendedLlmKind): string {
  return `${PROVIDER_KIND_LABELS[kind]} (Setup)`;
}

/** Маркер setup-записи LLM для варианта: «<бренд> (Setup)». */
export function llmSetupName(kind: RecommendedLlmKind): string {
  return setupName(kind);
}

/** Маркер setup-записи STT/TTS ветки: «ElevenLabs (Setup)» / «OpenRouter (Setup)». */
export function voiceSetupName(variant: RecommendedVariant): string {
  return setupName(variant === 'openrouter' ? 'openrouter' : 'elevenlabs');
}

/** Модели STT/TTS ветки — для сводки финального шага. */
export function voiceSetupModels(variant: RecommendedVariant): { stt: string; tts: string } {
  const setup = variant === 'openrouter' ? RECOMMENDED_OPENROUTER_SETUP : RECOMMENDED_SETUP;
  return { stt: setup.stt.model, tts: setup.tts.model };
}

/**
 * «Своя» запись STT/TTS мастера — маркер ЛЮБОЙ ветки при совпадающем kind. Повторный
 * прогон с другой веткой обновляет прежнюю свою запись (со сменой kind и имени), а не
 * плодит вторую — как у LLM (isOwnLlmEntry).
 */
function isOwnVoiceEntry(p: { kind: string; name: string }): boolean {
  return (['separate', 'openrouter'] as const).some((variant) => {
    const kind = variant === 'openrouter' ? 'openrouter' : 'elevenlabs';
    return p.kind === kind && p.name === voiceSetupName(variant);
  });
}

/**
 * Мастер находит свою LLM-запись по имени и kind. При повторном прохождении
 * обновляет её даже при смене провайдера, сохраняя пользовательские записи.
 */
function isOwnLlmEntry(p: { kind: string; name: string }): boolean {
  return RECOMMENDED_LLM_OPTIONS.some((o) => o.kind === p.kind && p.name === llmSetupName(o.kind));
}

/**
 * Ввод мастера: ветка, ключ ElevenLabs, выбранный голос и вариант LLM с ключом к нему.
 * В ветке `openrouter` ключ ElevenLabs не используется, а llmKind — всегда `openrouter`
 * (llmKey — тот самый единственный ключ).
 */
export interface RecommendedInput {
  variant: RecommendedVariant;
  elevenLabsKey: string;
  voice: string;
  llmKind: RecommendedLlmKind;
  llmKey: string;
}

const MODULE_ORDER: readonly ModuleId[] = ['stt', 'llm', 'tts'];

// Черновики трёх setup-провайдеров из ввода мастера (та же форма, что шлют
// формы Modules — валидацию держит main/modules/normalizeProvider).
function buildDrafts(input: RecommendedInput): Record<ModuleId, ProviderDraft> {
  const oneKey = input.variant === 'openrouter';
  const llm = recommendedLlmOption(oneKey ? 'openrouter' : input.llmKind);
  const setup = oneKey ? RECOMMENDED_OPENROUTER_SETUP : RECOMMENDED_SETUP;
  // Ключ STT/TTS: в ветке одного ключа — тот же ключ OpenRouter, что у LLM.
  const voiceKey = oneKey ? input.llmKey : input.elevenLabsKey;
  const voiceName = voiceSetupName(input.variant);
  return {
    stt: {
      kind: setup.stt.kind,
      name: voiceName,
      apiKey: voiceKey,
      model: setup.stt.model,
      // language не задаём — автоопределение, как дефолт формы.
    },
    llm: {
      kind: llm.kind,
      name: llmSetupName(llm.kind),
      apiKey: input.llmKey,
      model: llm.model,
      supportsTools: true,
      supportsVision: true,
    },
    tts: {
      kind: setup.tts.kind,
      name: voiceName,
      apiKey: voiceKey,
      model: setup.tts.model,
      voice: input.voice,
      format: setup.tts.format,
    },
  };
}

/** Своя ли (setup-) запись модуля: маркер любой ветки (STT/TTS) или любого варианта (LLM). */
function isOwnEntry(module: ModuleId, p: { kind: string; name: string }): boolean {
  return module === 'llm' ? isOwnLlmEntry(p) : isOwnVoiceEntry(p);
}

/**
 * Модули, у которых сейчас активен ЧУЖОЙ (не setup-) провайдер — финальный шаг
 * мастера честно предупреждает, что активные будут переключены (сами записи
 * пользователя при этом не трогаются и остаются в списке).
 */
export function modulesLosingActiveProvider(): ModuleId[] {
  const modules = useModulesStore.getState().modules;
  if (!modules) return [];
  return MODULE_ORDER.filter((module) => {
    const config = modules[module];
    if (!config.selectedId) return false;
    const active = config.providers.find((p) => p.id === config.selectedId);
    return active !== undefined && !isOwnEntry(module, active);
  });
}

/**
 * Применить рекомендуемый сетап: на каждый модуль создать setup-провайдера
 * (или обновить свой прежний — поиск по имени-маркеру) и сделать его активным.
 * Бросает при ошибке IPC/валидации — модалка показывает и не закрывается.
 */
export async function applyRecommendedSetup(input: RecommendedInput): Promise<void> {
  const store = useModulesStore.getState();
  // Свежая карта модулей обязательна ДО поиска своих записей — иначе повторный
  // прогон мог бы не увидеть прежний setup-провайдер и наплодить дубли.
  if (store.modules === null) await store.refresh();
  const drafts = buildDrafts(input);
  for (const module of MODULE_ORDER) {
    const draft = drafts[module];
    const providers = (): { id: string; kind: string; name: string }[] =>
      useModulesStore.getState().modules?.[module]?.providers ?? [];
    // Своя запись: с тем же kind в приоритете (у LLM своих может оказаться
    // несколько — например, переименованные вручную), иначе
    // любая своя — её обновление сменит kind и имя на выбранный вариант.
    const own = providers().filter((p) => isOwnEntry(module, p));
    const existing = own.find((p) => p.kind === draft.kind) ?? own[0];
    let targetId: string;
    if (existing) {
      await useModulesStore.getState().updateProvider(module, existing.id, draft);
      targetId = existing.id;
    } else {
      await useModulesStore.getState().addProvider(module, draft);
      // add перечитал модуль из main (id присвоил он) — новая запись в конце
      // списка; берём последнюю с kind+именем черновика.
      const added = providers()
        .filter((p) => p.kind === draft.kind && p.name === draft.name)
        .at(-1);
      if (!added) throw new Error(`Setup provider was not found after saving (${module})`);
      targetId = added.id;
    }
    // selectProvider сам дёргает refreshProviders() оркестратора.
    await useModulesStore.getState().selectProvider(module, targetId);
  }
}
