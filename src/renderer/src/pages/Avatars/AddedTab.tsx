import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Image,
  Loader,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  UnstyledButton,
} from '@mantine/core';
import { Dropzone, type FileWithPath } from '@mantine/dropzone';
import {
  IconAlertCircle,
  IconCheck,
  IconCube,
  IconTrash,
  IconUpload,
  IconUser,
  IconX,
} from '@tabler/icons-react';
import { Trans, useTranslation } from 'react-i18next';
import { useAvatarCatalogStore, type CatalogAvatar } from '@renderer/store/useAvatarCatalogStore';
import { AvatarDetailsModal } from './AvatarDetailsModal';
import classes from './Avatars.module.scss';

// Вкладка UI «Added» объединяет встроенные, импортированные и скачанные модели.
// В карточках используем готовые PNG из workspace/avatars. Список обновляет
// родительская страница, поскольку он нужен и для вкладки UI «Explore».

/** Лимит размера загружаемого .vrm (модели VRoid бывают тяжёлыми). */
const MAX_VRM_SIZE = 200 * 1024 ** 2;

function AddedTab(): React.JSX.Element {
  // Тексты — i18n-неймспейс `avatars` (added.*); ошибка каталога из
  // стора — динамика (IPC), показывается как есть.
  const { t } = useTranslation('avatars');
  const { t: tCommon } = useTranslation('common');
  const avatars = useAvatarCatalogStore((s) => s.avatars);
  const selectedId = useAvatarCatalogStore((s) => s.selectedId);
  const loading = useAvatarCatalogStore((s) => s.loading);
  const error = useAvatarCatalogStore((s) => s.error);
  const importing = useAvatarCatalogStore((s) => s.importing);
  const deletingIds = useAvatarCatalogStore((s) => s.deletingIds);
  const importFromFile = useAvatarCatalogStore((s) => s.importFromFile);
  const select = useAvatarCatalogStore((s) => s.select);
  const remove = useAvatarCatalogStore((s) => s.remove);

  const navigate = useNavigate();

  const [uploadOpen, setUploadOpen] = useState(false);
  // Вид ошибки загрузки (не готовая строка): перевод — в рендере, чтобы алерт
  // перерисовался при смене языка (паттерн DocEditor).
  const [uploadError, setUploadError] = useState<'import' | 'reject' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogAvatar | null>(null);
  // Модалка подробностей (клик по превью). Аватар и «открыто» — раздельно:
  // при закрытии аватар не обнуляем, чтобы контент не мигал в exit-анимации.
  const [details, setDetails] = useState<CatalogAvatar | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openDetails = (avatar: CatalogAvatar): void => {
    setDetails(avatar);
    setDetailsOpen(true);
  };

  // Выбрать аватар и сразу уйти на Home — пользователь тут же видит выбранную модель
  // в рендере. Сначала ждём persist выбора, чтобы Home при монтировании прочитал уже
  // новый selectedAvatarId и загрузил нужную модель.
  const applyAvatar = async (id: string): Promise<void> => {
    await select(id);
    navigate('/main');
  };

  const handleDrop = async (files: FileWithPath[]): Promise<void> => {
    const file = files[0];
    if (!file) return;
    setUploadError(null);
    try {
      await importFromFile(file);
      setUploadOpen(false);
    } catch {
      setUploadError('import');
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    await remove(id);
  };

  return (
    <>
      <Group justify="flex-end">
        <Button
          size="xs"
          variant="light"
          leftSection={<IconUpload size={18} />}
          onClick={() => {
            setUploadError(null);
            setUploadOpen(true);
          }}
        >
          {t('added.upload')}
        </Button>
      </Group>

      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />} mt="md">
          {error}
        </Alert>
      )}

      <ScrollArea.Autosize mah="calc(100vh - 233px)" mt="md">
        {loading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : avatars.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('added.empty')}
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
            {avatars.map((avatar) => {
              const isSelected = avatar.id === selectedId;
              const isDeleting = deletingIds.includes(avatar.id);
              return (
                <Card
                  key={avatar.id}
                  withBorder
                  radius="md"
                  padding="sm"
                  // Акцентная рамка выбранного — внутрь, той же техникой, что общий
                  // обод карточек (_theme.scss): наружное box-shadow-кольцо резалось
                  // overflow'ом ScrollArea у крайних карточек сетки.
                  // Инлайн — осознанно: перебивает глобальный серый outline без войн
                  // специфичности; выбранность — данные, не CSS-состояние.
                  style={
                    isSelected
                      ? { outline: '1px solid var(--mantine-color-violet-5)', outlineOffset: -1 }
                      : undefined
                  }
                >
                  <Card.Section className={classes.previewSection}>
                    {avatar.thumbnail ? (
                      <Image
                        src={avatar.thumbnail}
                        alt={avatar.name}
                        className={classes.previewImage}
                      />
                    ) : (
                      // Превью ещё генерится (офскрин-рендер) — показываем лоадер.
                      <Stack align="center" gap={6}>
                        <Loader size="sm" />
                        <Text size="xs" c="dimmed">
                          {t('added.generatingPreview')}
                        </Text>
                      </Stack>
                    )}

                    {/* Кликабельный слой превью → модалка подробностей. Работает и пока
                        превью генерится: лицензия и автор от картинки не зависят. Бейдж
                        и корзина ниже подняты над слоем (z-index в scss). */}
                    <UnstyledButton
                      className={classes.previewButton}
                      aria-label={t('details.openAria', { name: avatar.name })}
                      onClick={() => openDetails(avatar)}
                    />

                    {isSelected && (
                      <Badge
                        className={classes.selectedBadge}
                        color="violet"
                        leftSection={<IconCheck size={12} />}
                      >
                        {t('added.inUse')}
                      </Badge>
                    )}

                    {/* Дефолтный аватар (deletable:false, main вычисляет по id)
                        удалить нельзя — кнопки нет вовсе; в main есть backstop-гард. */}
                    {avatar.deletable && (
                      <ActionIcon
                        className={classes.deleteButton}
                        variant="filled"
                        color="red"
                        size="sm"
                        aria-label={t('added.deleteAria')}
                        loading={isDeleting}
                        disabled={avatars.length <= 1}
                        onClick={() => setDeleteTarget(avatar)}
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    )}
                  </Card.Section>

                  <Group justify="space-between" mt="sm" mb="xs" wrap="nowrap">
                    <Text fw={500} truncate>
                      {avatar.name}
                    </Text>
                    {/* Бейдж Default — только у неудаляемого дефолта приложения
                        (PROTECTED_AVATAR_ID, по полю deletable из main). НЕ по builtin: в живых
                        каталогах флаг часто false (перекачанные с витрины дефолты),
                        бейдж не показывался вовсе. */}
                    {!avatar.deletable && (
                      <Badge variant="light" color="gray" size="sm">
                        {t('added.default')}
                      </Badge>
                    )}
                  </Group>

                  <Button
                    fullWidth
                    variant={isSelected ? 'filled' : 'light'}
                    color="violet"
                    leftSection={isSelected ? <IconCheck size={16} /> : <IconUser size={16} />}
                    disabled={isSelected}
                    onClick={() => void applyAvatar(avatar.id)}
                  >
                    {isSelected ? t('added.inUse') : t('added.use')}
                  </Button>
                </Card>
              );
            })}
          </SimpleGrid>
        )}
      </ScrollArea.Autosize>

      <Modal
        opened={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title={t('added.upload')}
        centered
        size="lg"
      >
        <Stack gap="md">
          {uploadError && (
            <Alert color="red" icon={<IconAlertCircle size={18} />}>
              {t(uploadError === 'import' ? 'added.importError' : 'added.rejectError')}
            </Alert>
          )}
          <Dropzone
            onDrop={(files) => void handleDrop(files)}
            onReject={() => setUploadError('reject')}
            accept={{ 'application/octet-stream': ['.vrm'], 'model/gltf-binary': ['.vrm'] }}
            maxSize={MAX_VRM_SIZE}
            maxFiles={1}
            multiple={false}
            loading={importing}
          >
            <Group justify="center" gap="lg" mih={180} style={{ pointerEvents: 'none' }}>
              <Dropzone.Accept>
                <ThemeIcon variant="light" color="violet" size={56} radius="md">
                  <IconUpload size={32} />
                </ThemeIcon>
              </Dropzone.Accept>
              <Dropzone.Reject>
                <ThemeIcon variant="light" color="red" size={56} radius="md">
                  <IconX size={32} />
                </ThemeIcon>
              </Dropzone.Reject>
              <Dropzone.Idle>
                <ThemeIcon variant="default" color="gray" size={56} radius="md">
                  <IconCube size={32} />
                </ThemeIcon>
              </Dropzone.Idle>

              <div>
                <Text size="xl" inline style={{ textAlign: 'center' }}>
                  {t('added.dropTitle')}
                </Text>
                <Text size="sm" c="dimmed" inline mt={10} style={{ textAlign: 'center' }}>
                  {t('added.dropHint')}
                </Text>
              </div>
            </Group>
          </Dropzone>
        </Stack>
      </Modal>

      <AvatarDetailsModal
        opened={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        avatar={details}
      />

      {/* Подтверждение удаления. Аватар, выбранный в другом профиле, удалить
          нельзя — тот профиль молча откатился бы на модель по умолчанию: модалка
          называет профили и предлагает выбрать там другой аватар. */}
      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={t('added.deleteTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {deleteTarget && deleteTarget.usedInProfiles.length > 0 ? (
              <Trans
                i18nKey="added.deleteInUse"
                ns="avatars"
                values={{
                  name: deleteTarget.name,
                  profiles: deleteTarget.usedInProfiles.join(', '),
                }}
                components={{ b: <b /> }}
              />
            ) : (
              <Trans
                i18nKey="added.deleteConfirm"
                ns="avatars"
                values={{ name: deleteTarget?.name ?? '' }}
                components={{ b: <b /> }}
              />
            )}
          </Text>
          <Group justify="flex-end">
            {deleteTarget && deleteTarget.usedInProfiles.length > 0 ? (
              <Button variant="default" onClick={() => setDeleteTarget(null)}>
                {tCommon('close')}
              </Button>
            ) : (
              <>
                <Button variant="default" onClick={() => setDeleteTarget(null)}>
                  {tCommon('cancel')}
                </Button>
                <Button
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  onClick={() => void confirmDelete()}
                >
                  {tCommon('delete')}
                </Button>
              </>
            )}
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

export { AddedTab };
