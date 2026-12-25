// Типы раздела Modules выводим из window-контракта (window.electronModules), НЕ
// импортируя src/preload/* — composite-проекты renderer/preload разведены (тот
// же приём, что в useAvatarCatalogStore). Единый источник формы провайдера —
// src/preload/api/modules.ts.

export type ModulesSettings = Awaited<ReturnType<typeof window.electronModules.getAll>>;
export type ModuleId = keyof ModulesSettings; // 'stt' | 'llm' | 'tts'
export type ModuleConfig = ModulesSettings[ModuleId];
export type ProviderConfig = ModuleConfig['providers'][number];
/** Черновик из формы (вход add/update). */
export type ProviderDraft = Parameters<typeof window.electronModules.add>[1];
export type ProviderKind = ProviderConfig['kind'];
export type TTSFormat = NonNullable<ProviderConfig['format']>;
