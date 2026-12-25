import { Button, Card, Group, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconMessage, IconMicrophone } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { KINDS_BY_MODULE } from '@renderer/pages/Modules/meta';

// UI «Recommended», «Minimal» и «Manual setup» задают порядок настройки
// провайдеров. Голос можно добавить и после настройки текстового чата.
// Число провайдеров берём из общего с Modules списка KINDS_BY_MODULE.

/** Kind'ы-«конструкторы» без бренда — в счёт поддерживаемых провайдеров не идут. */
const GENERIC_KINDS: ReadonlySet<string> = new Set(['openai-compatible', 'local']);

interface WelcomeStageProps {
  onRecommended: () => void;
  onTextOnly: () => void;
  onManual: () => void;
  onSkip: () => void;
}

// Карточка пути — одинаковая структура для всех трёх опций. Горизонтальная
// раскладка (иконка слева, текст во всю ширину) вертикальным списком: три
// колонки в модалке lg сжимали текст в столбики,
// а длинные локали (ru/de) только усугубляли.
function PathCard(props: {
  icon: React.ComponentType<{ size?: number | string }>;
  title: string;
  hint: string;
  onClick: () => void;
}): React.JSX.Element {
  const { icon: CardIcon, title, hint, onClick } = props;
  return (
    <Card
      component="button"
      type="button"
      withBorder
      padding="md"
      style={{ cursor: 'pointer', textAlign: 'left' }}
      onClick={onClick}
    >
      <Group gap="md" wrap="nowrap" align="flex-start">
        <ThemeIcon variant="light" size="lg" style={{ flexShrink: 0 }}>
          <CardIcon size={18} />
        </ThemeIcon>
        <Stack gap={4}>
          <Text fw={600} size="sm">
            {title}
          </Text>
          <Text size="sm" c="dimmed">
            {hint}
          </Text>
        </Stack>
      </Group>
    </Card>
  );
}

function WelcomeStage({
  onRecommended,
  onTextOnly,
  onManual,
  onSkip,
}: WelcomeStageProps): React.JSX.Element {
  const { t } = useTranslation('onboarding');
  // Считаем каждого провайдера один раз. Универсальные способы подключения
  // не представляют отдельных провайдеров.
  const providerCount = new Set(
    Object.values(KINDS_BY_MODULE)
      .flat()
      .filter((kind) => !GENERIC_KINDS.has(kind)),
  ).size;
  const intro = t('welcome.intro', {
    providers: t('welcome.providers', { count: providerCount }),
  });
  return (
    <Stack gap="md">
      <Text size="sm">{intro}</Text>
      <Stack gap="sm">
        <PathCard
          // Микрофон вместо молнии: иконка должна
          // читаться как «голосовой режим», а не как «скорость».
          icon={IconMicrophone}
          title={t('welcome.recommended')}
          hint={t('welcome.recommendedHint')}
          onClick={onRecommended}
        />
        <PathCard
          icon={IconMessage}
          title={t('welcome.minimal')}
          hint={t('welcome.minimalHint')}
          onClick={onTextOnly}
        />
        <PathCard
          icon={IconAdjustmentsHorizontal}
          title={t('welcome.manual')}
          hint={t('welcome.manualHint')}
          onClick={onManual}
        />
      </Stack>
      <Group justify="flex-end">
        <Button variant="subtle" color="gray" onClick={onSkip}>
          {t('welcome.skip')}
        </Button>
      </Group>
    </Stack>
  );
}

export { WelcomeStage };
