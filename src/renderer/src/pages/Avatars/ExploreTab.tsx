import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Center,
  Image,
  Loader,
  ScrollArea,
  SimpleGrid,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { IconAlertCircle, IconCheck, IconDownload } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useMarketplaceStore, type MarketplaceItem } from '@renderer/store/useMarketplaceStore';
import { useAvatarCatalogStore } from '@renderer/store/useAvatarCatalogStore';
import { AvatarDetailsModal } from './AvatarDetailsModal';
import classes from './Avatars.module.scss';

// Таб «Explore» — удалённая витрина-маркетплейс
// (index.json на сервере). Карточки того же размера, что в Added, но без
// «In use» и удаления: вместо «Use this avatar» — кнопка Download. Признак «уже
// скачан» выводится из локального каталога (id совпадает) — тогда кнопка
// неактивна и показывает «Downloaded». Скачивание идёт в main; во время него на
// кнопке лоадер. Механизм в main/сторе по-прежнему зовётся marketplace
// (useMarketplaceStore, avatars:marketplaceList) — переименован только UI-слой.

function ExploreTab(): React.JSX.Element {
  // Тексты — i18n-неймспейс `avatars` (explore.*); ошибка из стора —
  // динамика (IPC/сеть), показывается как есть.
  const { t } = useTranslation('avatars');
  const items = useMarketplaceStore((s) => s.items);
  const loading = useMarketplaceStore((s) => s.loading);
  const error = useMarketplaceStore((s) => s.error);
  const downloadingIds = useMarketplaceStore((s) => s.downloadingIds);
  const refresh = useMarketplaceStore((s) => s.refresh);
  const download = useMarketplaceStore((s) => s.download);

  // Локальные id — чтобы отметить уже скачанные модели.
  const localAvatars = useAvatarCatalogStore((s) => s.avatars);
  const localIds = new Set(localAvatars.map((a) => a.id));

  // Модалка подробностей (клик по превью): лицензия и автор — из манифеста,
  // видны ещё до скачивания. Элемент и «открыто» — раздельно (без мигания при закрытии).
  const [details, setDetails] = useState<MarketplaceItem | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openDetails = (item: MarketplaceItem): void => {
    setDetails(item);
    setDetailsOpen(true);
  };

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

      <ScrollArea.Autosize mah="calc(100vh - 187px)">
        {loading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : items.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('explore.empty')}
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
            {items.map((item) => {
              const isDownloaded = localIds.has(item.id);
              const isDownloading = downloadingIds.includes(item.id);
              return (
                <Card key={item.id} withBorder radius="md" padding="sm">
                  <Card.Section className={classes.previewSection}>
                    {item.thumbnail ? (
                      <Image
                        src={item.thumbnail}
                        alt={item.name}
                        className={classes.previewImage}
                      />
                    ) : (
                      <Text size="xs" c="dimmed">
                        {t('explore.noPreview')}
                      </Text>
                    )}

                    {/* Кликабельный слой превью → модалка подробностей (как в Added). */}
                    <UnstyledButton
                      className={classes.previewButton}
                      aria-label={t('details.openAria', { name: item.name })}
                      onClick={() => openDetails(item)}
                    />
                  </Card.Section>

                  <Text fw={500} truncate mt="sm" mb="xs">
                    {item.name}
                  </Text>

                  <Button
                    fullWidth
                    variant={isDownloaded ? 'light' : 'filled'}
                    color="violet"
                    leftSection={
                      isDownloaded ? <IconCheck size={16} /> : <IconDownload size={16} />
                    }
                    loading={isDownloading}
                    disabled={isDownloaded}
                    onClick={() => void download(item.id)}
                  >
                    {isDownloaded ? t('explore.downloaded') : t('explore.download')}
                  </Button>
                </Card>
              );
            })}
          </SimpleGrid>
        )}
      </ScrollArea.Autosize>

      <AvatarDetailsModal
        opened={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        avatar={details}
      />
    </>
  );
}

export { ExploreTab };
