import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
} from '@mantine/core';
import { IconAlertCircle, IconPlus, IconTrash, IconUpload } from '@tabler/icons-react';
import { Trans, useTranslation } from 'react-i18next';
import { useSkillsStore } from '@renderer/store/useSkillsStore';
import { SkillCard } from './SkillCard';
import { UploadSkillModal } from './UploadSkillModal';

// Страница «Added» (роут /skills, таб-маршрут внутри SkillsTabs) — локальная
// библиотека скиллов (workspace/skills). Карточки во всю ширину (образец
// Connectors), над списком — «Create skill» (страница /skills/new) и
// «Upload skill» (модалка zip/SKILL.md). Удаление — с подтверждением.

function AddedPage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `skills` (added.*); ошибка из стора —
  // динамика (IPC), показывается как есть.
  const { t } = useTranslation('skills');
  const { t: tCommon } = useTranslation('common');
  const skills = useSkillsStore((s) => s.skills);
  const loading = useSkillsStore((s) => s.loading);
  const error = useSkillsStore((s) => s.error);
  const mutatingIds = useSkillsStore((s) => s.mutatingIds);
  const remove = useSkillsStore((s) => s.remove);
  const disableInOtherProfiles = useSkillsStore((s) => s.disableInOtherProfiles);
  const setEnabled = useSkillsStore((s) => s.setEnabled);

  const navigate = useNavigate();

  const [uploadOpen, setUploadOpen] = useState(false);
  // Цель подтверждения удаления — по id, а карточка берётся из списка: после «Выключить в
  // этих профилях» модалка сразу видит обновлённое usedInProfiles.
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const deleteTarget = skills.find((s) => s.id === deleteId) ?? null;
  const usedIn = deleteTarget?.usedInProfiles ?? [];
  const closeDelete = (): void => setDeleteId(null);

  const confirmDelete = async (): Promise<void> => {
    if (!deleteId) return;
    setDeleteId(null);
    await remove(deleteId);
  };

  return (
    <>
      <Group justify="flex-end" gap="xs">
        <Button
          size="xs"
          leftSection={<IconPlus size={18} />}
          onClick={() => navigate('/skills/new')}
        >
          {t('added.create')}
        </Button>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconUpload size={18} />}
          onClick={() => setUploadOpen(true)}
        >
          {t('added.upload')}
        </Button>
      </Group>

      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />} mt="md">
          {error}
        </Alert>
      )}

      <ScrollArea.Autosize mah="calc(100vh - 234px)">
        {loading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : skills.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('added.empty')}
          </Text>
        ) : (
          <Stack gap="xs">
            {skills.map((skill) => (
              <SkillCard
                key={skill.id}
                skill={skill}
                loading={mutatingIds.includes(skill.id)}
                onEdit={(s) => navigate(`/skills/${s.id}/edit`)}
                onDelete={(s) => setDeleteId(s.id)}
                onToggleEnabled={(s, enabled) => void setEnabled(s.id, enabled)}
              />
            ))}
          </Stack>
        )}
      </ScrollArea.Autosize>

      <UploadSkillModal opened={uploadOpen} onClose={() => setUploadOpen(false)} />

      {/* Подтверждение удаления. Скилл, включённый в другом профиле, удалить
          нельзя: модалка называет профили и выключает его там одной кнопкой. */}
      <Modal
        opened={deleteTarget !== null}
        onClose={closeDelete}
        title={t('added.deleteTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            <Trans
              i18nKey={usedIn.length > 0 ? 'added.deleteInUse' : 'added.deleteConfirm'}
              ns="skills"
              values={{
                name: deleteTarget ? (deleteTarget.displayName ?? deleteTarget.name) : '',
                profiles: usedIn.join(', '),
              }}
              components={{ b: <b /> }}
            />
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={closeDelete}>
              {tCommon('cancel')}
            </Button>
            {usedIn.length > 0 ? (
              <Button
                loading={deleteId !== null && mutatingIds.includes(deleteId)}
                onClick={() => deleteId && void disableInOtherProfiles(deleteId)}
              >
                {tCommon('disableInProfiles')}
              </Button>
            ) : (
              <Button
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => void confirmDelete()}
              >
                {tCommon('delete')}
              </Button>
            )}
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

export { AddedPage };
