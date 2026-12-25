import { useState } from 'react';
import {
  Center,
  ColorInput,
  Divider,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Slider,
  Stack,
  Switch,
  Text,
  Title,
  useMantineColorScheme,
} from '@mantine/core';
import { IconContrast, IconMoon, IconSun } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSubtitlesStore } from '@renderer/store/useSubtitlesStore';

// Таб Appearance раздела Settings: тема приложения + субтитры
// поверх аватара. Контент в ScrollArea (как VoicePage) —
// с настройками субтитров секция перестала влезать в невысокое окно.

// Пределы настроек субтитров — зеркало SUBTITLES_* в src/main/store.ts (валидация
// на границе IPC); при изменении править оба места.
const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 32;
const HIDE_DELAY_MIN_SEC = 1;
const HIDE_DELAY_MAX_SEC = 300;

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const COLOR_SWATCHES = ['#ffffff', '#ffd43b', '#74c0fc', '#63e6be', '#ff8787', '#212529'];

function SettingsAppearancePage(): React.JSX.Element {
  const { t } = useTranslation('settings');
  const { colorScheme, setColorScheme } = useMantineColorScheme();

  const settings = useSubtitlesStore((s) => s.settings);
  const setSettings = useSubtitlesStore((s) => s.setSettings);

  // Черновик пикера цвета: при наборе руками значение бывает невалидным («#ff»),
  // и контролируемый инпут должен его показывать; в стор уходят только валидные
  // hex (запись в main стор дебаунсит сам). Синк из стора — паттерн «adjust state
  // during render» (React docs, эффект с setState запрещён линтом): черновик
  // обновляется только при ВНЕШНЕМ изменении settings.color (загрузка из main на
  // старте) — пользовательские правки уходят в стор синхронно, и settings.color
  // уже равен черновику, сброса не происходит.
  const [colorDraft, setColorDraft] = useState(settings.color);
  const [prevStoreColor, setPrevStoreColor] = useState(settings.color);
  if (prevStoreColor !== settings.color) {
    setPrevStoreColor(settings.color);
    if (settings.color !== colorDraft) setColorDraft(settings.color);
  }

  return (
    // Высота = вьюпорт минус хедер и шапка раздела (как в VoicePage); isolation:
    // isolate — замкнуть стэкинг-контекст, чтобы индикатор SegmentedControl не
    // перекрывал плавающую полосу прокрутки ScrollArea (прецедент ConnectorCard).
    <ScrollArea h="calc(100dvh - 187px)">
      <Stack gap="md" style={{ isolation: 'isolate' }}>
        <Title order={4}>{t('appearance.themeTitle')}</Title>
        <Divider my="0" />
        <SegmentedControl
          value={colorScheme}
          onChange={(v) => setColorScheme(v as typeof colorScheme)}
          data={[
            {
              value: 'light',
              label: (
                <Center style={{ gap: 8 }}>
                  <IconSun size={16} />
                  <span>{t('appearance.light')}</span>
                </Center>
              ),
            },
            {
              value: 'dark',
              label: (
                <Center style={{ gap: 8 }}>
                  <IconMoon size={16} />
                  <span>{t('appearance.dark')}</span>
                </Center>
              ),
            },
            {
              value: 'auto',
              label: (
                <Center style={{ gap: 8 }}>
                  <IconContrast size={16} />
                  <span>{t('appearance.system')}</span>
                </Center>
              ),
            },
          ]}
        />

        <Title order={4} mt="md">
          {t('appearance.subtitles.title')}
        </Title>
        <Divider my="0" />
        {/* Вёрстка групп «подпись + контрол» — паттерн VoicePage: Stack gap="xs" с
            отдельным Text-лейблом (подпись не зажата maw инпута и не переносится) и
            приглушением зависимой группы через opacity, когда её тогл выключен. */}
        <Switch
          label={t('appearance.subtitles.enable.label')}
          description={t('appearance.subtitles.enable.description')}
          checked={settings.enabled}
          onChange={(e) => setSettings({ enabled: e.currentTarget.checked })}
        />
        <Stack gap="xs" maw={340} style={{ opacity: settings.enabled ? 1 : 0.5 }}>
          <Text size="sm" fw={500}>
            {t('appearance.subtitles.fontSize')}
          </Text>
          <Slider
            value={settings.fontSize}
            onChange={(v) => setSettings({ fontSize: v })}
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={1}
            label={(v) => `${v} px`}
            marks={[
              { value: 12, label: '12' },
              { value: 18, label: '18' },
              { value: 24, label: '24' },
              { value: 32, label: '32' },
            ]}
            disabled={!settings.enabled}
            mb="lg" // подписи marks выступают вниз — даём им место до следующего блока
          />
        </Stack>
        <Stack gap="xs" style={{ opacity: settings.enabled ? 1 : 0.5 }}>
          <Text size="sm" fw={500}>
            {t('appearance.subtitles.fontColor')}
          </Text>
          <ColorInput
            value={colorDraft}
            onChange={(v) => {
              setColorDraft(v);
              if (HEX_COLOR_RE.test(v)) setSettings({ color: v });
            }}
            format="hex"
            swatches={COLOR_SWATCHES}
            disabled={!settings.enabled}
            maw={240}
          />
        </Stack>
        <Switch
          label={t('appearance.subtitles.autoHide.label')}
          description={t('appearance.subtitles.autoHide.description')}
          checked={settings.autoHide}
          onChange={(e) => setSettings({ autoHide: e.currentTarget.checked })}
          disabled={!settings.enabled}
        />
        <Stack gap="xs" style={{ opacity: settings.enabled && settings.autoHide ? 1 : 0.5 }}>
          <Text size="sm" fw={500}>
            {t('appearance.subtitles.hideDelay')}
          </Text>
          <NumberInput
            value={settings.hideDelaySec}
            onChange={(v) => {
              // Персистим только валидное целое в пределах; строку/пустое поле во
              // время набора игнорируем (clampBehavior строгий, дробь запрещена).
              if (typeof v === 'number' && Number.isFinite(v)) {
                const sec = Math.min(
                  HIDE_DELAY_MAX_SEC,
                  Math.max(HIDE_DELAY_MIN_SEC, Math.round(v)),
                );
                setSettings({ hideDelaySec: sec });
              }
            }}
            min={HIDE_DELAY_MIN_SEC}
            max={HIDE_DELAY_MAX_SEC}
            step={1}
            clampBehavior="strict"
            allowDecimal={false}
            disabled={!settings.enabled || !settings.autoHide}
            maw={160}
          />
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export { SettingsAppearancePage };
