// Типы раздела Web Search выводим из window-контракта (window.electronSearch), НЕ
// импортируя src/preload/* — composite-проекты renderer/preload разведены (тот же
// приём, что в pages/Modules/types.ts). Единый источник формы провайдера —
// src/preload/api/search.ts.

export type SearchSettings = Awaited<ReturnType<typeof window.electronSearch.getAll>>;
export type SearchProviderConfig = SearchSettings['providers'][number];
/** Черновик из формы (вход add/update). */
export type SearchProviderDraft = Parameters<typeof window.electronSearch.add>[0];
export type SearchProviderKind = SearchProviderConfig['kind'];
