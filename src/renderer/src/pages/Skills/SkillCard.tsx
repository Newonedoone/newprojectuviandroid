import {
  ActionIcon,
  Badge,
  Card,
  Group,
  LoadingOverlay,
  Switch,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { IconPencil, IconTool, IconTrash } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { SkillSummary } from '@renderer/store/useSkillsStore';

// Презентационная карточка одного скилла (таб Added, образец ConnectorCard).
// Без доступа к стору/IPC — только пропсы и колбэки; оркестрация в AddedPage.
// Клик по карточке открывает редактирование; свитч/иконки останавливают
// всплытие, чтобы не открывать редактор заодно.

interface SkillCardProps {
  skill: SkillSummary;
  onEdit: (s: SkillSummary) => void;
  onDelete: (s: SkillSummary) => void;
  onToggleEnabled: (s: SkillSummary, enabled: boolean) => void;
  /** Идёт операция со скиллом (свитч/удаление) — накрыть оверлеем. */
  loading?: boolean;
}

function SkillCard({
  skill: s,
  onEdit,
  onDelete,
  onToggleEnabled,
  loading = false,
}: SkillCardProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `skills` (card.*); имя/описание/слаг — данные.
  const { t } = useTranslation('skills');
  return (
    <Card
      withBorder
      radius="md"
      pos="relative"
      // isolation:isolate — замкнуть стэкинг-контекст карточки, чтобы z-index
      // LoadingOverlay не перекрывал плавающую полосу прокрутки ScrollArea.
      style={{ cursor: loading ? 'default' : 'pointer', isolation: 'isolate' }}
      onClick={() => {
        if (!loading) onEdit(s);
      }}
    >
      <LoadingOverlay
        visible={loading}
        zIndex={5}
        overlayProps={{ blur: 2, radius: 'md' }}
        loaderProps={{ size: 'sm' }}
      />
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
          <ThemeIcon variant="light" color={s.enabled ? 'violet' : 'gray'} radius="md">
            <IconTool size={18} />
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap">
              <Text fw={500} truncate>
                {s.displayName ?? s.name}
              </Text>
              {s.hasScripts && (
                <Tooltip label={t('card.scriptsTooltip')}>
                  <Badge size="xs" color="yellow" variant="light">
                    {t('card.scriptsBadge')}
                  </Badge>
                </Tooltip>
              )}
            </Group>
            {s.description && (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {s.description}
              </Text>
            )}
            {/* Слаг = имя, которым скилл зовёт load_skill (и имя папки). */}
            <Text size="xs" c="dimmed" mt={4} truncate>
              {s.name}
            </Text>
          </div>
        </Group>
        <Group gap={4} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
          <Tooltip label={s.enabled ? t('card.disable') : t('card.enable')}>
            <Switch
              checked={s.enabled}
              onChange={(e) => onToggleEnabled(s, e.currentTarget.checked)}
              aria-label={t('card.toggleAria')}
            />
          </Tooltip>
          <Tooltip label={t('card.edit')}>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={t('card.edit')}
              onClick={() => onEdit(s)}
            >
              <IconPencil size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('card.delete')}>
            <ActionIcon
              color="red"
              variant="subtle"
              aria-label={t('card.delete')}
              onClick={() => onDelete(s)}
            >
              <IconTrash size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>
    </Card>
  );
}

export { SkillCard };
