import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Group, SimpleGrid, Stack, Text, Title, ScrollArea } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useModulesStore } from '@renderer/store/useModulesStore';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import { useSearchStore } from '@renderer/store/useSearchStore';
import { MODULES } from './meta';
import { SummaryCard } from './SummaryCard';
import { SEARCH_CARD } from './search/meta';
import type { ModuleId } from './types';

// Главная страница раздела Modules: карточки модулей пайплайна (слух/мозг/голос =
// STT/LLM/TTS, домен `modules`) + карточка Web Search (домен `search`). Клик по
// карточке → страница настройки провайдеров. Бейдж — имя активного провайдера или
// «Not configured» (у всех карточек, включая Web Search: бесплатного дефолта нет).
// Тексты — i18n-неймспейс `modules`; тексты карточек берутся по id
// модуля (`meta.<id>.*`), имена провайдеров в бейджах — данные.
function ModulesPage(): React.JSX.Element {
  const { t } = useTranslation('modules');
  const navigate = useNavigate();
  const modules = useModulesStore((s) => s.modules);
  const refresh = useModulesStore((s) => s.refresh);
  const setModuleEnabled = useModulesStore((s) => s.setModuleEnabled);
  const searchSettings = useSearchStore((s) => s.settings);
  const refreshSearch = useSearchStore((s) => s.refresh);
  const setSearchEnabled = useSearchStore((s) => s.setEnabled);
  const openWizard = useOnboardingStore((s) => s.openWizard);

  useEffect(() => {
    void refresh();
    void refreshSearch();
  }, [refresh, refreshSearch]);

  // Имя активного провайдера модуля (для бейджа), либо null.
  const activeName = (id: ModuleId): string | null => {
    const config = modules?.[id];
    if (!config?.selectedId) return null;
    return config.providers.find((p) => p.id === config.selectedId)?.name ?? null;
  };

  // Имя активного провайдера поиска, либо null (тогда веб-поиск неактивен — дефолта нет).
  const activeSearchName =
    searchSettings?.selectedId != null
      ? (searchSettings.providers.find((p) => p.id === searchSettings.selectedId)?.name ?? null)
      : null;

  return (
    // Страница — колонка ровно в высоту рабочей области (100dvh минус хедер AppShell), сетка
    // карточек забирает остаток через flex: 1. Высота хедера раздела плавает (кнопка Setup
    // assistant в узком окне переносится на вторую строку, длинные локали переносят
    // подзаголовок), поэтому фиксированный calc(100dvh - Npx) у ScrollArea не годится: число
    // верно только для одной раскладки — в остальных лишнее место снизу или обрезка.
    <Stack p="md" gap="md" h="calc(100dvh - var(--app-shell-header-height, 50px))">
      {/* Хедер раздела + постоянная точка входа в мастер настройки. */}
      <Group justify="space-between" align="flex-start">
        <Box>
          <Title order={2}>{t('title')}</Title>
          <Text c="dimmed" size="sm">
            {t('subtitle')}
          </Text>
        </Box>
        <Button variant="default" leftSection={<IconSparkles size={16} />} onClick={openWizard}>
          {t('setupAssistant')}
        </Button>
      </Group>

      <ScrollArea style={{ flex: 1, minHeight: 0 }}>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 2 }} spacing="md">
          {MODULES.map((meta) => {
            const active = activeName(meta.id);
            // Тумблер модуля: показывается только при выбранном
            // провайдере (иначе выключать нечего); отсутствие записи = включён.
            const enabled = modules?.[meta.id]?.enabled !== false;
            return (
              <SummaryCard
                key={meta.id}
                icon={meta.icon}
                title={t(`meta.${meta.id}.title`)}
                tech={t(`meta.${meta.id}.tech`)}
                description={t(`meta.${meta.id}.description`)}
                badge={active ?? t('notConfigured')}
                badgeActive={active !== null && enabled}
                moduleSwitch={
                  active !== null
                    ? {
                        enabled,
                        onToggle: (next) => void setModuleEnabled(meta.id, next),
                        ariaLabel: t('moduleSwitchAria', { module: t(`meta.${meta.id}.title`) }),
                      }
                    : undefined
                }
                onClick={() => navigate(`/modules/${meta.id}`)}
              />
            );
          })}

          {/* Web Search — отдельный домен `search`; без выбранного провайдера неактивен. */}
          <SummaryCard
            icon={SEARCH_CARD.icon}
            title={t('searchMeta.title')}
            tech={t('searchMeta.tech')}
            description={t('searchMeta.description')}
            badge={activeSearchName ?? t('notConfigured')}
            badgeActive={activeSearchName !== null && searchSettings?.enabled !== false}
            moduleSwitch={
              activeSearchName !== null
                ? {
                    enabled: searchSettings?.enabled !== false,
                    onToggle: (next) => void setSearchEnabled(next),
                    ariaLabel: t('moduleSwitchAria', { module: t('searchMeta.title') }),
                  }
                : undefined
            }
            onClick={() => navigate('/modules/search')}
          />
        </SimpleGrid>
      </ScrollArea>
    </Stack>
  );
}

export { ModulesPage };
