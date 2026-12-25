import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PROVIDER_KIND_LABELS, hasFreeTier } from './meta';
import type { ModuleId, ProviderKind } from './types';

export interface KindOption {
  value: ProviderKind;
  label: string;
}

/**
 * В списках выбора провайдера для Modules и мастера настройки добавляем
 * пометку о бесплатном доступе по FREE_TIER_KINDS. Текст и скобки задаёт
 * перевод detail.freeTier. На карточках оставляем только название провайдера.
 */
export function useKindOptions(module: ModuleId, kinds: readonly ProviderKind[]): KindOption[] {
  const { t } = useTranslation('modules');
  return useMemo(
    () =>
      kinds.map((kind) => {
        const name = PROVIDER_KIND_LABELS[kind];
        return {
          value: kind,
          label: hasFreeTier(module, kind) ? t('detail.freeTier', { name }) : name,
        };
      }),
    [module, kinds, t],
  );
}
