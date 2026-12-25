import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Avatar,
  Combobox,
  Group,
  Text,
  UnstyledButton,
  useCombobox,
} from '@mantine/core';
import {
  IconCheck,
  IconPencil,
  IconPlus,
  IconSelector,
  IconTrash,
  IconUser,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useCompanionStore } from '@renderer/store/useCompanionStore';
import { useProfilesStore, type ProfileSummary } from '@renderer/store/useProfilesStore';
import { CreateProfileModal, DeleteProfileModal, RenameProfileModal } from './ProfileModals';
import classes from './ProfileSwitcher.module.scss';

// Переключатель профилей-персонажей внизу сайдбара: кнопка с превью
// аватара и именем активного профиля, список открывается вверх и шире сайдбара. В
// строках — переименование и удаление (у активного удаления нет: сначала
// переключиться), внизу — «Новый профиль». Выбор профиля — сразу переключение: main
// меняет профиль и перезагружает окно Home.

function ProfileAvatar({
  profile,
  size,
}: {
  profile: ProfileSummary | undefined;
  size: number;
}): React.JSX.Element {
  return (
    <Avatar
      src={profile?.avatarThumbnail ?? null}
      size={size}
      alt={profile?.name}
      classNames={{ image: classes.avatarImage }}
    >
      <IconUser size={size * 0.55} />
    </Avatar>
  );
}

function ProfileSwitcher(): React.JSX.Element {
  const { t } = useTranslation('layout');
  const profiles = useProfilesStore((s) => s.profiles);
  const switching = useProfilesStore((s) => s.switching);
  const refresh = useProfilesStore((s) => s.refresh);
  const switchTo = useProfilesStore((s) => s.switchTo);
  // Профиль меняется только в простое (как и сессия): ход агента, режим редактирования
  // на Home или запуск компаньона держат переключатель недоступным.
  const busy = useAssistantStore((s) => s.busy);
  const suspended = useAssistantStore((s) => s.suspended);
  const companionBusy = useCompanionStore((s) => s.busy);
  const disabled = busy || suspended || companionBusy || switching;

  const combobox = useCombobox();
  const [error, setError] = useState<string | null>(null);
  // Открытая модалка. Цель при закрытии не обнуляем (только opened), чтобы содержимое не
  // мигало в exit-анимации; key растёт на каждое открытие — форма монтируется заново.
  const [dialog, setDialog] = useState<{
    kind: 'create' | 'rename' | 'delete';
    profile: ProfileSummary | null;
    key: number;
  }>({ kind: 'create', profile: null, key: 0 });
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDialog = (
    kind: 'create' | 'rename' | 'delete',
    profile: ProfileSummary | null,
  ): void => {
    setDialog((d) => ({ kind, profile, key: d.key + 1 }));
    setDialogOpen(true);
  };
  const closeDialog = (): void => setDialogOpen(false);

  useEffect(() => {
    void refresh().catch((e) => console.error('[ProfileSwitcher] refresh failed:', e));
  }, [refresh]);

  const active = profiles.find((p) => p.active);

  const switchProfile = async (id: string): Promise<void> => {
    setError(null);
    try {
      await switchTo(id);
    } catch (e) {
      setError(t('profiles.switchFailed', { error: String(e) }));
    }
  };

  // Иконка в строке списка: не выбирать строку, закрыть список, открыть модалку.
  const rowAction =
    (open: () => void) =>
    (e: React.MouseEvent): void => {
      e.stopPropagation();
      combobox.closeDropdown();
      open();
    };

  return (
    <>
      <Combobox
        store={combobox}
        position="top-start"
        width={260}
        onOptionSubmit={(id) => {
          combobox.closeDropdown();
          if (id !== active?.id) void switchProfile(id);
        }}
      >
        <Combobox.Target>
          <UnstyledButton
            className={classes.target}
            disabled={disabled}
            aria-label={t('profiles.switch')}
            onClick={() => {
              setError(null);
              combobox.toggleDropdown();
            }}
          >
            <ProfileAvatar profile={active} size={32} />
            <Text size="sm" fw={500} truncate flex={1} miw={0}>
              {active?.name}
            </Text>
            <IconSelector size={16} style={{ flexShrink: 0 }} />
          </UnstyledButton>
        </Combobox.Target>

        <Combobox.Dropdown>
          <Combobox.Options mah={280} style={{ overflowY: 'auto' }}>
            {profiles.map((p) => (
              <Combobox.Option value={p.id} key={p.id} active={p.active}>
                <Group gap="sm" wrap="nowrap">
                  <ProfileAvatar profile={p} size={28} />
                  <Text size="sm" truncate flex={1} miw={0}>
                    {p.name}
                  </Text>
                  {p.active && <IconCheck size={16} style={{ flexShrink: 0 }} />}
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label={t('profiles.renameAria')}
                    onClick={rowAction(() => openDialog('rename', p))}
                  >
                    <IconPencil size={14} />
                  </ActionIcon>
                  {!p.active && (
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      aria-label={t('profiles.deleteAria')}
                      onClick={rowAction(() => openDialog('delete', p))}
                    >
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Group>
              </Combobox.Option>
            ))}
          </Combobox.Options>
          <Combobox.Footer>
            <UnstyledButton
              className={classes.target}
              onClick={() => {
                combobox.closeDropdown();
                openDialog('create', null);
              }}
            >
              <IconPlus size={16} />
              <Text size="sm">{t('profiles.newProfile')}</Text>
            </UnstyledButton>
          </Combobox.Footer>
        </Combobox.Dropdown>
      </Combobox>

      {error && (
        <Text size="xs" c="red" mt={4}>
          {error}
        </Text>
      )}

      <CreateProfileModal
        opened={dialogOpen && dialog.kind === 'create'}
        formKey={dialog.key}
        onClose={closeDialog}
        onCreated={(id) => void switchProfile(id)}
      />
      <RenameProfileModal
        opened={dialogOpen && dialog.kind === 'rename'}
        formKey={dialog.key}
        profile={dialog.profile}
        onClose={closeDialog}
      />
      <DeleteProfileModal
        opened={dialogOpen && dialog.kind === 'delete'}
        formKey={dialog.key}
        profile={dialog.profile}
        onClose={closeDialog}
      />
    </>
  );
}

export { ProfileSwitcher };
