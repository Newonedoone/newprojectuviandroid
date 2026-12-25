import { useState } from 'react';
import { Alert, Group, Modal, Stack, Text, Textarea, TextInput, ThemeIcon } from '@mantine/core';
import { Dropzone, type FileWithPath } from '@mantine/dropzone';
import { IconAlertCircle, IconFileZip, IconUpload, IconX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSkillsStore } from '@renderer/store/useSkillsStore';

// Модалка «Upload skill»: опциональные Название/Описание + Dropzone, принимающий
// zip-архив папки скилла или одиночный SKILL.md. Заполненные поля переопределяют
// frontmatter (description и metadata.displayName); для файла без валидного
// frontmatter Название обязательно (из него генерится слаг) — main вернёт
// понятную ошибку. Скиллы со scripts/ принимаются как есть — скрипты никогда
// не исполняются (бейдж на карточке).
//
// Состояние полей живёт во внутренней форме НАМЕРЕННО: Mantine Modal
// размонтирует содержимое при закрытии, поэтому каждое открытие начинается с
// чистого состояния само — без reset-эффекта (react-hooks/set-state-in-effect).

/** Лимит размера файла (совпадает с MAX_SKILL_ARCHIVE_BYTES в main). */
const MAX_UPLOAD_SIZE = 30 * 1024 ** 2;

interface UploadSkillModalProps {
  opened: boolean;
  onClose: () => void;
}

function UploadSkillModal({ opened, onClose }: UploadSkillModalProps): React.JSX.Element {
  const { t } = useTranslation('skills');
  return (
    <Modal opened={opened} onClose={onClose} title={t('added.upload')} centered size="lg">
      <UploadSkillForm onClose={onClose} />
    </Modal>
  );
}

function UploadSkillForm({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation('skills');
  const importing = useSkillsStore((s) => s.importing);
  const importSkill = useSkillsStore((s) => s.importSkill);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // Ошибка двух родов: 'reject' — статический ключ (файл не прошёл Dropzone),
  // message — динамика из main (текст импорта как есть). Перевод — в рендере.
  const [error, setError] = useState<{ kind: 'reject' } | { kind: 'message'; text: string } | null>(
    null,
  );

  const handleDrop = async (files: FileWithPath[]): Promise<void> => {
    const file = files[0];
    if (!file) return;
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const kind = /\.zip$/i.test(file.name) ? 'zip' : 'md';
      await importSkill({
        kind,
        bytes,
        name: name.trim() || null,
        description: description.trim() || null,
      });
      onClose();
    } catch (err) {
      setError({ kind: 'message', text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <Stack gap="md">
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />}>
          {error.kind === 'reject' ? t('upload.rejectError') : error.text}
        </Alert>
      )}

      <TextInput
        label={t('upload.nameLabel')}
        description={t('upload.nameDescription')}
        placeholder={t('upload.namePlaceholder')}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <Textarea
        label={t('upload.descriptionLabel')}
        description={t('upload.descriptionDescription')}
        placeholder={t('upload.descriptionPlaceholder')}
        autosize
        minRows={2}
        maxLength={1024}
        value={description}
        onChange={(e) => setDescription(e.currentTarget.value)}
      />

      <Dropzone
        onDrop={(files) => void handleDrop(files)}
        onReject={() => setError({ kind: 'reject' })}
        accept={{
          'application/zip': ['.zip'],
          'application/x-zip-compressed': ['.zip'],
          'text/markdown': ['.md'],
          'text/plain': ['.md'],
        }}
        maxSize={MAX_UPLOAD_SIZE}
        maxFiles={1}
        multiple={false}
        loading={importing}
      >
        <Group justify="center" gap="lg" mih={140} style={{ pointerEvents: 'none' }}>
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
              <IconFileZip size={32} />
            </ThemeIcon>
          </Dropzone.Idle>

          <div>
            <Text size="xl" inline style={{ textAlign: 'center' }}>
              {t('upload.dropTitle')}
            </Text>
            <Text size="sm" c="dimmed" inline mt={10} style={{ textAlign: 'center' }}>
              {t('upload.dropHint')}
            </Text>
          </div>
        </Group>
      </Dropzone>
    </Stack>
  );
}

export { UploadSkillModal };
