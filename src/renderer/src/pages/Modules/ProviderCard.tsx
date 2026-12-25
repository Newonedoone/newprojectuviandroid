import { ActionIcon, Badge, Button, Card, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { PROVIDER_KIND_LABELS } from './meta';
import type { ProviderConfig } from './types';

// Карточка одного добавленного провайдера в списке модуля: подпись + краткие
// детали (kind/модель/голос), бейдж «In use» для активного, «Use this» (radio-
// семантика — активен один) и удаление. Клик по карточке открывает редактирование.
// Кнопки останавливают всплытие, чтобы не открывать модалку заодно.

interface Props {
  provider: ProviderConfig;
  active: boolean;
  deleting: boolean;
  onEdit: () => void;
  onUse: () => void;
  onDelete: () => void;
}

function ProviderCard({
  provider,
  active,
  deleting,
  onEdit,
  onUse,
  onDelete,
}: Props): React.JSX.Element {
  // Тексты — i18n-неймспейс `modules` (card.*); имя провайдера, модель,
  // голос, kind-бренд — данные/имена собственные.
  const { t } = useTranslation('modules');
  // Краткая строка деталей под именем (без секретов — ключ не показываем).
  // model может быть пустым (xAI STT/TTS — model-less эндпоинты) — не показываем дырку.
  const details: string[] = [PROVIDER_KIND_LABELS[provider.kind]];
  if (provider.model) details.push(provider.model);
  // У OpenCode два плана с разными baseURL/каталогами — показываем какой.
  if (provider.kind === 'opencode') details.push(provider.plan === 'zen' ? 'Zen' : 'Go');
  if (provider.voice) details.push(t('card.detailVoice', { voice: provider.voice }));
  if (provider.format) details.push(provider.format.toUpperCase());
  if (provider.language) details.push(t('card.detailLang', { lang: provider.language }));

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
          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
            <Text size="sm" c="dimmed" truncate style={{ minWidth: 0 }}>
              {details.join(' · ')}
            </Text>
            {/* Capability-бейджи (только LLM): function-calling / зрение — те же признаки,
                что гейтят инструменты и системный промпт (supportsTools default-on,
                supportsVision только при явном true). */}
            {provider.module === 'llm' && (
              <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                {provider.supportsTools !== false && (
                  <Tooltip label={t('card.toolsTooltip')}>
                    <Badge size="xs" variant="light" color="blue">
                      {t('card.toolsBadge')}
                    </Badge>
                  </Tooltip>
                )}
                {provider.supportsVision === true && (
                  <Tooltip label={t('card.visionTooltip')}>
                    <Badge size="xs" variant="light" color="grape">
                      {t('card.visionBadge')}
                    </Badge>
                  </Tooltip>
                )}
              </Group>
            )}
          </Group>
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

export { ProviderCard };
