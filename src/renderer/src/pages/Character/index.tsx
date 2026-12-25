import { Outlet } from 'react-router-dom';
import { Stack, Tabs, Title } from '@mantine/core';
import { useNavigate, useLocation } from 'react-router-dom';
import { IconBrain, IconMessageChatbot, IconUser } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';

function CharacterPage(): React.JSX.Element {
  const { t } = useTranslation('character');
  const navigate = useNavigate();
  const location = useLocation();

  const currentTab = location.pathname.endsWith('/me')
    ? 'me'
    : location.pathname.endsWith('/memory')
      ? 'memory'
      : 'agent';

  return (
    <Stack p="md">
      <Title order={2}>{t('title')}</Title>

      <Tabs
        value={currentTab}
        onChange={(value) => {
          if (value === 'agent') navigate('/character');
          if (value === 'me') navigate('/character/me');
          if (value === 'memory') navigate('/character/memory');
        }}
      >
        <Tabs.List>
          <Tabs.Tab value="agent" leftSection={<IconMessageChatbot size={16} />}>
            {t('tabs.agent')}
          </Tabs.Tab>
          <Tabs.Tab value="me" leftSection={<IconUser size={16} />}>
            {t('tabs.me')}
          </Tabs.Tab>
          <Tabs.Tab value="memory" leftSection={<IconBrain size={16} />}>
            {t('tabs.memory')}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <Outlet />
    </Stack>
  );
}

export { CharacterPage };
