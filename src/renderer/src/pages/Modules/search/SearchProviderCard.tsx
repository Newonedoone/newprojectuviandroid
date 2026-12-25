import { ActionIcon, Badge, Button, Card, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { SEARCH_PROVIDER_KIND_LABELS } from './meta';
import type { SearchProviderConfig } from './types';

// Карточка одного добавленного провайдера поиска: подпись + краткие детали (kind, для
// SearXNG — baseURL), бейдж «In use» для активного, «Use this» (radio-семантика —
// активен один) и удаление; клик по карточке — редактирование (кнопки
// останавливают всплытие). Секреты (API-ключ) не показываем. Аналог
// pages/Modules/ProviderCard.tsx, но для домена `search`.

interface Props {
  provider: SearchProviderConfig;
  active: boolean;
  deleting: boolean;
  onEdit: () => void;
  onUse: () => void;
  onDelete: () => void;
}

function SearchProviderCard({
  provider,
  active,
  deleting,
  onEdit,
  onUse,
  onDelete,
}: Props): React.JSX.Element {
  // Тексты — i18n-неймспейс `modules` (card.*; общие с ProviderCard ключи).
  const { t } = useTranslation('modules');
  const details: string[] = [SEARCH_PROVIDER_KIND_LABELS[provider.kind]];
  if (provider.kind === 'searxng') details.push(provider.baseURL);

  return (
    <Card
      withBorder
      padding="md"
      radius="md"
      style={{ cursor: 'pointer' }}
      onClick={() => {
        if (!deleting) onEdit();
      }}
    >
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Stack gap={4} style={{ minWidth: 0 }}>
          <Group gap="xs">
            <Text fw={600} truncate>
              {provider.name}
            </Text>
            {active && (
              <Badge color="violet" variant="light">
                {t('card.inUse')}
              </Badge>
            )}
          </Group>
          <Text size="sm" c="dimmed" truncate>
            {details.join(' · ')}
          </Text>
        </Stack>

        <Group gap="xs" wrap="nowrap">
          <Button
            size="xs"
            variant={active ? 'light' : 'filled'}
            onClick={(e) => {
              e.stopPropagation();
              onUse();
            }}
            disabled={active || deleting}
          >
            {active ? t('card.inUse') : t('card.useThis')}
          </Button>
          <Tooltip label={t('card.delete')}>
            <ActionIcon
              variant="default"
              color="gray"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              loading={deleting}
              aria-label={t('card.deleteAria')}
            >
              <IconTrash size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>
    </Card>
  );
}

export { SearchProviderCard };
