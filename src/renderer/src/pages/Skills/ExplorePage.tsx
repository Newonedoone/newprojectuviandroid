import { useEffect } from 'react';
import {
  Alert,
  Button,
  Card,
  Center,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { IconAlertCircle, IconCheck, IconDownload, IconTool } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSkillsMarketplaceStore } from '@renderer/store/useSkillsMarketplaceStore';
import { useSkillsStore } from '@renderer/store/useSkillsStore';

// Страница UI «Explore» (/skills/explore) показывает удалённый каталог навыков
// (index.json на сервере, образец ExploreTab аватаров, но карточки списком во
// всю ширину). Скиллы отсюда нельзя редактировать/удалять/смотреть — только
// кнопка Download. Признак «уже скачан» выводится из локального каталога (id
// совпадает) — тогда кнопка неактивна и показывает «Downloaded». Скачивание
// идёт в main. Механизм в main/сторе зовётся marketplace — переименован
// только UI-слой.

function ExplorePage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `skills` (explore.*); ошибка из стора —
  // динамика (IPC/сеть), показывается как есть.
  const { t } = useTranslation('skills');
  const items = useSkillsMarketplaceStore((s) => s.items);
  const loading = useSkillsMarketplaceStore((s) => s.loading);
  const error = useSkillsMarketplaceStore((s) => s.error);
  const downloadingIds = useSkillsMarketplaceStore((s) => s.downloadingIds);
  const refresh = useSkillsMarketplaceStore((s) => s.refresh);
  const download = useSkillsMarketplaceStore((s) => s.download);

  // Локальные id — чтобы отметить уже скачанные скиллы.
  const localSkills = useSkillsStore((s) => s.skills);
  const localIds = new Set(localSkills.map((s) => s.id));

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />}>
          {error}
        </Alert>
      )}

      {/* Без ряда кнопок Create/Upload список выше, чем на Added (186 против 232). */}
      <ScrollArea.Autosize mah="calc(100vh - 188px)">
        {loading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : items.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('explore.empty')}
          </Text>
        ) : (
          <Stack gap="xs">
            {items.map((item) => {
              const isDownloaded = localIds.has(item.id);
              const isDownloading = downloadingIds.includes(item.id);
              return (
                <Card key={item.id} withBorder radius="md">
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
                      <ThemeIcon variant="light" color="violet" radius="md">
                        <IconTool size={18} />
                      </ThemeIcon>
                      <div style={{ minWidth: 0 }}>
                        <Text fw={500} truncate>
                          {item.name}
                        </Text>
                        {item.description && (
                          <Text size="xs" c="dimmed" lineClamp={2}>
                            {item.description}
                          </Text>
                        )}
                      </div>
                    </Group>
                    <Button
                      size="xs"
                      variant={isDownloaded ? 'light' : 'filled'}
                      color="violet"
                      leftSection={
                        isDownloaded ? <IconCheck size={16} /> : <IconDownload size={16} />
                      }
                      loading={isDownloading}
                      disabled={isDownloaded}
                      onClick={() => void download(item.id)}
                      style={{ flexShrink: 0 }}
                    >
                      {isDownloaded ? t('explore.downloaded') : t('explore.download')}
                    </Button>
                  </Group>
                </Card>
              );
            })}
          </Stack>
        )}
      </ScrollArea.Autosize>
    </>
  );
}

export { ExplorePage };
