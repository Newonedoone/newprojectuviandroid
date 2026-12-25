import { useEffect, useState } from 'react';
import { Stack, Tabs, Title } from '@mantine/core';
import { IconBuildingStore, IconDeviceDesktop } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useAvatarCatalogStore } from '@renderer/store/useAvatarCatalogStore';
import { AddedTab } from './AddedTab';
import { ExploreTab } from './ExploreTab';

// Страница каталога аватаров: два таба.
// UI «Added» показывает встроенные, импортированные и скачанные модели.
// UI «Explore» использует каталог marketplace и позволяет скачать модель.
// Локальный каталог грузим на уровне шелла — он нужен обоим табам (Explore по
// нему определяет, какие модели уже скачаны).

function AvatarsPage(): React.JSX.Element {
  const { t } = useTranslation('avatars');
  const [tab, setTab] = useState<string | null>('added');
  const refresh = useAvatarCatalogStore((s) => s.refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Stack p="md">
      <Title order={2}>{t('title')}</Title>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="added" leftSection={<IconDeviceDesktop size={16} />}>
            {t('tabs.added')}
          </Tabs.Tab>
          <Tabs.Tab value="marketplace" leftSection={<IconBuildingStore size={16} />}>
            {t('tabs.explore')}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="added" pt="md">
          <AddedTab />
        </Tabs.Panel>
        <Tabs.Panel value="marketplace" pt="md">
          <ExploreTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

export { AvatarsPage };
