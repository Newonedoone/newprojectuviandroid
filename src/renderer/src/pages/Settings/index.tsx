import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Group, Stack, Tabs, Title } from '@mantine/core';
import {
  IconMicrophone,
  IconPalette,
  IconSpy,
  IconCode,
  IconShieldLock,
  IconTool,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { LanguageSelect } from './LanguageSelect';

// Шелл раздела Settings — табы-МАРШРУТЫ по образцу CharacterPage:
// Tabs.List + Outlet, активный таб выводится из pathname. Разделы: Security
// (разрешения и доступ к файлам, /settings), Voice (interruption + wake
// word + speaker recognition, /settings/voice), Appearance (тема,
// /settings/appearance), Privacy (анонимная статистика,
// /settings/privacy), Tools (встроенные инструменты, /settings/tools),
// API (HTTP-вход к агенту, /settings/api).
// Контент и скролл — в подстраницах (*Page.tsx). Напротив заголовка — селект
// языка интерфейса, виден на всех табах.
//
// ⚠️ Ряд табов при нехватке ширины ПЕРЕНОСИТСЯ на вторую строку (у Mantine
// Tabs.List `flex-wrap: wrap`, встроенного скролла/оверфлоу нет). На минимальной
// ширине окна (800) в длинных локалях это штатно; поэтому названия табов держим
// короткими.

function SettingsPage(): React.JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation('settings');

  const currentTab = location.pathname.endsWith('/voice')
    ? 'voice'
    : location.pathname.endsWith('/appearance')
      ? 'appearance'
      : location.pathname.endsWith('/privacy')
        ? 'privacy'
        : location.pathname.endsWith('/tools')
          ? 'tools'
          : location.pathname.endsWith('/api')
            ? 'api'
            : 'security';

  return (
    <Stack p="md" gap="md">
      <Group justify="space-between" align="center">
        <Title order={2}>{t('title')}</Title>
        <LanguageSelect />
      </Group>

      <Tabs
        value={currentTab}
        onChange={(value) => {
          if (value === 'security') navigate('/settings');
          if (value === 'voice') navigate('/settings/voice');
          if (value === 'appearance') navigate('/settings/appearance');
          if (value === 'privacy') navigate('/settings/privacy');
          if (value === 'tools') navigate('/settings/tools');
          if (value === 'api') navigate('/settings/api');
        }}
      >
        <Tabs.List>
          <Tabs.Tab value="security" leftSection={<IconShieldLock size={16} />}>
            {t('tabs.security')}
          </Tabs.Tab>
          <Tabs.Tab value="voice" leftSection={<IconMicrophone size={16} />}>
            {t('tabs.voice')}
          </Tabs.Tab>
          <Tabs.Tab value="appearance" leftSection={<IconPalette size={16} />}>
            {t('tabs.appearance')}
          </Tabs.Tab>
          <Tabs.Tab value="privacy" leftSection={<IconSpy size={16} />}>
            {t('tabs.privacy')}
          </Tabs.Tab>
          <Tabs.Tab value="tools" leftSection={<IconTool size={16} />}>
            {t('tabs.tools')}
          </Tabs.Tab>
          <Tabs.Tab value="api" leftSection={<IconCode size={16} />}>
            {t('tabs.api')}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <Outlet />
    </Stack>
  );
}

export { SettingsPage };
