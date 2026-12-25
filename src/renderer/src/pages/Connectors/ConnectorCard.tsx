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
import { IconKey, IconPlug, IconPlugConnected, IconTrash, IconWorld } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { Connector } from '@renderer/store/useConnectorsStore';
import { presetDescription } from './preset-i18n';

// Презентационная карточка одного MCP-коннектора (для страницы Connectors). Без доступа к
// стору/IPC — только пропсы и колбэки; вся оркестрация (открыть модалку, toggle, delete) в
// родителе. Клик по карточке открывает настройки; свитч/delete останавливают всплытие, чтобы
// не открывать модалку заодно. `loading` (идёт подключение/отключение по сети) накрывает
// карточку блюр-оверлеем с лоадером и блокирует ввод — чтобы не было ощущения зависания.
// Тексты — i18n-неймспейс `connectors` (card.*); имя коннектора, значения
// transport/auth и текст ошибки — данные/технические токены, не переводятся. Описание:
// у ИЗВЕСТНЫХ пресетов — перевод (курируемый каталог, см. preset-i18n.ts),
// у кастомных — пользовательская строка как есть.

interface ConnectorCardProps {
  connector: Connector;
  onOpen: (c: Connector) => void;
  onToggleEnabled: (c: Connector, enabled: boolean) => void;
  onDelete: (c: Connector) => void;
  /** Идёт сетевая операция с коннектором (toggle подключения) — показать оверлей. */
  loading?: boolean;
}

function ConnectorIcon({ c }: { c: Connector }): React.JSX.Element {
  if (c.status === 'connected') return <IconPlugConnected size={18} />;
  if (c.auth === 'apikey') return <IconKey size={18} />;
  if (c.transport === 'stdio') return <IconPlug size={18} />;
  return <IconWorld size={18} />;
}

function ConnectorCard({
  connector: c,
  onOpen,
  onToggleEnabled,
  onDelete,
  loading = false,
}: ConnectorCardProps): React.JSX.Element {
  const { t } = useTranslation('connectors');
  const description = presetDescription(t, c);

  // Бейдж статуса подключения (внутри компонента — нужен t). Несконфигуренный
  // пресет статуса НЕ показывает (бейдж «Available» убран — он ничего не давал;
  // сам факт «не настроен» виден по отсутствию свитча/тулов).
  const statusBadge = (): React.JSX.Element | null => {
    if (!c.configured) return null;
    switch (c.status) {
      case 'connected':
        return (
          <Badge size="xs" color="teal" variant="light">
            {t('card.connected')}
          </Badge>
        );
      case 'connecting':
        return (
          <Badge size="xs" color="gray" variant="light">
            {t('card.connecting')}
          </Badge>
        );
      case 'error':
        return (
          <Badge size="xs" color="red" variant="light">
            {t('card.error')}
          </Badge>
        );
      case 'unsupported':
        return (
          <Badge size="xs" color="yellow" variant="light">
            {c.auth === 'oauth' ? t('card.signIn') : t('card.unsupported')}
          </Badge>
        );
      default:
        return (
          <Badge size="xs" color="gray" variant="light">
            {t('card.disabled')}
          </Badge>
        );
    }
  };

  return (
    <Card
      withBorder
      radius="md"
      pos="relative"
      // isolation:isolate — замкнуть стэкинг-контекст карточки, чтобы z-index
      // LoadingOverlay не «вырывался» наверх и не перекрывал полосу прокрутки ScrollArea
      // (она плавающая, поверх правого края контента, и живёт уровнем выше карточки).
      style={{ cursor: loading ? 'default' : 'pointer', isolation: 'isolate' }}
      onClick={() => {
        if (!loading) onOpen(c);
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
          <ThemeIcon
            variant="light"
            color={c.status === 'connected' ? 'teal' : c.configured ? 'gray' : 'blue'}
            radius="md"
          >
            <ConnectorIcon c={c} />
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap">
              <Text fw={500} truncate>
                {c.name}
              </Text>
              {statusBadge()}
              {c.source === 'custom' && (
                <Badge size="xs" color="grape" variant="light">
                  {t('card.custom')}
                </Badge>
              )}
            </Group>
            {description && (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {description}
              </Text>
            )}
            <Text size="xs" c="dimmed" mt={2} truncate>
              {c.transport.toUpperCase()}
              {c.url ? ` · ${c.url}` : ''} · {t('card.auth', { auth: c.auth })}
              {c.configured && c.toolNames.length > 0
                ? ` · ${t('card.toolsCount', { count: c.toolNames.length })}`
                : ''}
            </Text>
            {c.status === 'error' && c.error && (
              <Text size="xs" c="red" mt={2} lineClamp={2}>
                {c.error}
              </Text>
            )}
          </div>
        </Group>
        <Group gap={4} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
          {c.configured && (
            <Tooltip label={c.enabled ? t('card.disable') : t('card.enable')}>
              <Switch
                checked={c.enabled}
                onChange={(e) => onToggleEnabled(c, e.currentTarget.checked)}
                aria-label={t('card.toggleAria')}
              />
            </Tooltip>
          )}
          {c.source === 'custom' && (
            <Tooltip label={t('card.delete')}>
              <ActionIcon
                color="red"
                variant="subtle"
                aria-label={t('card.delete')}
                onClick={() => onDelete(c)}
              >
                <IconTrash size={18} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>
    </Card>
  );
}

export { ConnectorCard };
