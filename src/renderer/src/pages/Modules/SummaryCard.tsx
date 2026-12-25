import { Badge, Box, Card, Center, Group, Stack, Switch, Text, Title } from '@mantine/core';
import type { Icon } from '@tabler/icons-react';

// Презентационная карточка модуля на ModulesPage (иконка + свитчер модуля +
// бейдж активного провайдера + заголовок «от лица агента» + тех-пояснение +
// описание). Общая для AI-модулей (STT/LLM/TTS, домен `modules`) и раздела
// Web Search (домен `search`) — бейдж/свитчер/навигацию задаёт хост-страница.
//
// Показываем переключатель только при наличии выбранного провайдера.
// Название провайдера располагается под иконкой, чтобы оставить место для переключателя.

interface Props {
  icon: Icon;
  title: string;
  /** Тех-подпись под заголовком (STT/LLM/TTS — аббревиатура, Search — Search Engine). */
  tech: string;
  description: string;
  /** Текст бейджа (имя активного провайдера или плейсхолдер). */
  badge: string;
  /** Активен ли провайдер (определяет вид бейджа: light/violet vs outline/gray). */
  badgeActive: boolean;
  /**
   * Свитчер модуля: undefined — не показывать (провайдер не выбран).
   * aria-label передаёт хост (у карточек разные подписи через i18n).
   */
  moduleSwitch?: { enabled: boolean; onToggle: (enabled: boolean) => void; ariaLabel: string };
  onClick: () => void;
}

function SummaryCard({
  icon: Icon,
  title,
  tech,
  description,
  badge,
  badgeActive,
  moduleSwitch,
  onClick,
}: Props): React.JSX.Element {
  // Выключен свитчером: акцент иконки гасится — белый в тёмной схеме,
  // нейтральный серый в светлой (белое на светлой плитке gray-1 не читалось бы).
  const dimmedIcon = moduleSwitch !== undefined && !moduleSwitch.enabled;
  return (
    <Card withBorder radius="md" padding="lg" onClick={onClick} style={{ cursor: 'pointer' }}>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          {/* Используем фон вторичных кнопок, чтобы иконка выделялась на карточке. */}
          <Center
            style={{
              width: 48,
              height: 48,
              flexShrink: 0,
              borderRadius: 'var(--mantine-radius-md)',
              background: 'light-dark(var(--mantine-color-gray-1), var(--mantine-color-dark-5))',
              color: dimmedIcon
                ? 'light-dark(var(--mantine-color-gray-6), var(--mantine-color-white))'
                : 'light-dark(var(--mantine-color-violet-6), var(--mantine-color-violet-4))',
            }}
          >
            <Icon size={26} stroke={1.5} />
          </Center>
          {/* Свитчер модуля: stopPropagation — клик по тумблеру не должен
              проваливаться в onClick карточки (навигацию на страницу модуля);
              курсор на треке — pointer (у Mantine дефолт cursorType 'default'). */}
          {moduleSwitch && (
            <Box onClick={(e) => e.stopPropagation()} style={{ cursor: 'default' }}>
              <Switch
                checked={moduleSwitch.enabled}
                onChange={(e) => moduleSwitch.onToggle(e.currentTarget.checked)}
                aria-label={moduleSwitch.ariaLabel}
                styles={{ track: { cursor: 'pointer' } }}
              />
            </Box>
          )}
        </Group>
        <Box>
          <Badge
            variant={badgeActive ? 'light' : 'outline'}
            color={badgeActive ? 'violet' : 'gray'}
          >
            {badge}
          </Badge>
        </Box>
        <Box>
          <Title order={4}>{title}</Title>
          <Text size="sm" c="dimmed">
            {tech}
          </Text>
        </Box>
        <Text size="sm">{description}</Text>
      </Stack>
    </Card>
  );
}

export { SummaryCard };
