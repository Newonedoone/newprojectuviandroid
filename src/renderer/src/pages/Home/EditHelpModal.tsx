import { Divider, Group, Modal, Stack, Text, ThemeIcon } from '@mantine/core';
import {
  IconArrowsVertical,
  IconChevronLeft,
  IconDeviceFloppy,
  IconRestore,
  IconRotate3d,
  IconZoomIn,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';

// Справка режима редактирования положения аватара (иконка «?» в стеке
// editActions на Home). Чисто презентационная модалка: жесты мыши (поворот /
// вертикаль / масштаб), затем кнопки режима — с теми же иконками, что и на
// канвасе, чтобы пользователь сопоставил их визуально. Тексты — i18n
// `home:edit.helpModal.*`.

interface EditHelpModalProps {
  opened: boolean;
  onClose: () => void;
}

interface HelpRowProps {
  icon: React.ReactNode;
  label: string;
  body: string;
}

function HelpRow({ icon, label, body }: HelpRowProps): React.JSX.Element {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <ThemeIcon variant="light" size="lg">
        {icon}
      </ThemeIcon>
      <div>
        <Text size="sm" fw={600}>
          {label}
        </Text>
        <Text size="sm" c="dimmed">
          {body}
        </Text>
      </div>
    </Group>
  );
}

function EditHelpModal({ opened, onClose }: EditHelpModalProps): React.JSX.Element {
  const { t } = useTranslation('home');

  return (
    <Modal opened={opened} onClose={onClose} title={t('edit.helpModal.title')} centered size="lg">
      <Stack gap="md">
        <Text size="sm">{t('edit.helpModal.intro')}</Text>
        <HelpRow
          icon={<IconRotate3d size={18} />}
          label={t('edit.helpModal.rotateLabel')}
          body={t('edit.helpModal.rotateBody')}
        />
        <HelpRow
          icon={<IconArrowsVertical size={18} />}
          label={t('edit.helpModal.moveLabel')}
          body={t('edit.helpModal.moveBody')}
        />
        <HelpRow
          icon={<IconZoomIn size={18} />}
          label={t('edit.helpModal.zoomLabel')}
          body={t('edit.helpModal.zoomBody')}
        />
        <Divider />
        <HelpRow
          icon={<IconDeviceFloppy size={18} />}
          label={t('edit.helpModal.saveLabel')}
          body={t('edit.helpModal.saveBody')}
        />
        <HelpRow
          icon={<IconRestore size={18} />}
          label={t('edit.helpModal.resetLabel')}
          body={t('edit.helpModal.resetBody')}
        />
        <HelpRow
          icon={<IconChevronLeft size={18} />}
          label={t('edit.helpModal.exitLabel')}
          body={t('edit.helpModal.exitBody')}
        />
      </Stack>
    </Modal>
  );
}

export { EditHelpModal };
