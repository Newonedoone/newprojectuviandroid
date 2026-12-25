import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Tabs, Title } from '@mantine/core';
import { IconBuildingStore, IconTool } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSkillsStore } from '@renderer/store/useSkillsStore';

// Шелл списочной части раздела Skills: табы-МАРШРУТЫ по образцу CharacterPage
// (Tabs.List без панелей, контент — Outlet, активный таб выводится из pathname):
//   /skills         — Added (локальная библиотека, AddedPage);
// /skills/explore — Explore (удалённая витрина, ExplorePage).
// Страницы создания/редактирования (/skills/new, /skills/:skillId/edit) живут
// СНАРУЖИ этого шелла (сиблинги в router) — у них табов нет.
// Локальный каталог грузим здесь — он нужен обоим табам (Explore по нему
// определяет, какие скиллы уже скачаны).
// Поддержку инструментов проверяет main при подключении навыков к модели.

function SkillsTabs(): React.JSX.Element {
  const { t } = useTranslation('skills');
  const navigate = useNavigate();
  const location = useLocation();
  const refresh = useSkillsStore((s) => s.refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const currentTab = location.pathname.endsWith('/explore') ? 'explore' : 'added';

  return (
    <>
      <Title order={2}>{t('title')}</Title>

      <Tabs
        value={currentTab}
        onChange={(value) => {
          if (value === 'added') navigate('/skills');
          if (value === 'explore') navigate('/skills/explore');
        }}
      >
        <Tabs.List>
          <Tabs.Tab value="added" leftSection={<IconTool size={16} />}>
            {t('tabs.added')}
          </Tabs.Tab>
          <Tabs.Tab value="explore" leftSection={<IconBuildingStore size={16} />}>
            {t('tabs.explore')}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <Outlet />
    </>
  );
}

export { SkillsTabs };
