import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, Group, Stack, Text, ThemeIcon } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useModulesStore } from '@renderer/store/useModulesStore';
import { MODULES } from '@renderer/pages/Modules/meta';
import type { ModuleId } from '@renderer/pages/Modules/types';

// Manual-путь мастера: чек-лист-хаб вместо линейного степпера.
// Формы провайдеров НЕ дублируются (единственный их источник — страницы
// Modules): каждая строка объясняет, на что влияет выбор, показывает живой
// статус модуля и уводит deep-link'ом на его страницу (мастер закрывается).
// Вернувшись в мастер кнопкой «Setup assistant», пользователь видит свежие
// статусы — карта модулей перечитывается при каждом открытии модалки.

// «На что влияет выбор» — краткий гид per модуль: i18n-ключи
// onboarding:manual.guidance.<id>.

interface ManualChecklistProps {
  /** Назад на welcome-экран. */
  onBack: () => void;
  onClose: () => void;
}

function ManualChecklist({ onBack, onClose }: ManualChecklistProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `onboarding` (manual.*); заголовки модулей —
  // из неймспейса `modules` (meta.<id>.title, единый источник с ModulesPage).
  const { t } = useTranslation('onboarding');
  const { t: tModules } = useTranslation('modules');
  const navigate = useNavigate();
  const modules = useModulesStore((s) => s.modules);

  // Имя активного провайдера модуля (как на карточках ModulesPage), либо null.
  const activeName = (id: ModuleId): string | null => {
    const config = modules?.[id];
    if (!config?.selectedId) return null;
    return config.providers.find((p) => p.id === config.selectedId)?.name ?? null;
  };

  const configure = (id: ModuleId): void => {
    onClose();
    navigate(`/modules/${id}`);
  };

  return (
    <Stack gap="sm">
      <Text size="sm">{t('manual.intro')}</Text>
      {MODULES.map((meta) => {
        const active = activeName(meta.id);
        const Icon = meta.icon;
        return (
          <Card key={meta.id} withBorder padding="sm">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              {/* minWidth:0 — сжимается текстовая колонка (переносом строк), а не кнопка. */}
              <Group gap="sm" align="flex-start" wrap="nowrap" style={{ minWidth: 0 }}>
                <ThemeIcon variant="light" size="lg" style={{ flexShrink: 0 }}>
                  <Icon size={18} />
                </ThemeIcon>
                <Stack gap={2}>
                  <Group gap="xs">
                    <Text fw={600} size="sm">
                      {tModules(`meta.${meta.id}.title`)}
                    </Text>
                    {active !== null ? (
                      <Badge color="green" variant="light" size="sm">
                        {active}
                      </Badge>
                    ) : (
                      <Badge color="gray" variant="light" size="sm">
                        {t('manual.notConfigured')}
                      </Badge>
                    )}
                  </Group>
                  <Text size="sm" c="dimmed">
                    {t(`manual.guidance.${meta.id}`)}
                  </Text>
                </Stack>
              </Group>
              <Button
                size="xs"
                variant="default"
                style={{ flexShrink: 0 }}
                onClick={() => configure(meta.id)}
              >
                {t('manual.configure')}
              </Button>
            </Group>
          </Card>
        );
      })}
      <Group justify="space-between" mt="xs">
        <Button variant="subtle" color="gray" onClick={onBack}>
          {t('manual.back')}
        </Button>
        <Button variant="default" onClick={onClose}>
          {t('manual.done')}
        </Button>
      </Group>
    </Stack>
  );
}

export { ManualChecklist };
