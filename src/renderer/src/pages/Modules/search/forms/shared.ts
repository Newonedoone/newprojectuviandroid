import type { SearchProviderConfig, SearchProviderDraft } from '../types';

// Общий контракт пропсов форм провайдеров поиска. Сами формы — по компоненту на
// «способ авторизации» (ApiKeyForm для brave/tavily/firecrawl, SearxngForm для
// searxng), собираются в реестр (registry.tsx). Зеркалит подход
// pages/Modules/providers/shared.ts, но для домена `search`.

export interface SearchProviderFormProps {
  /** Идёт сохранение (дизейбл submit). */
  saving: boolean;
  /**
   * Редактируемый провайдер: задан → форма префиллит поля из него
   * (включая сохранённый API-ключ — он маскирован в PasswordInput). Страница передаёт
   * initial только форме его kind; формы дополнительно сужают по kind (страховка типов).
   */
  initial?: SearchProviderConfig;
  /** Отдать собранный черновик наверх (валидация — на стороне main). */
  onSubmit: (draft: SearchProviderDraft) => void;
  onCancel: () => void;
}
