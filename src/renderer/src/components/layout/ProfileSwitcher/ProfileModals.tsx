import { useState } from 'react';
import { Button, Group, Modal, Radio, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import { Trans, useTranslation } from 'react-i18next';
import {
  PROFILE_NAME_MAX,
  useProfilesStore,
  type NewProfileSource,
  type ProfileSummary,
} from '@renderer/store/useProfilesStore';

// Модалки переключателя профилей: создание, переименование, удаление.
// Форма внутри модалки монтируется заново на каждое открытие (`formKey` от
// переключателя) — поля начинаются с чистого листа без сброса в эффектах, а цель
// (профиль) при закрытии не обнуляется, чтобы содержимое не мигало в exit-анимации.
// Имя проверяем здесь же (пустое / занятое без учёта регистра), чтобы показать ошибку
// на языке UI; main проверяет то же самое как страховка границы.

type NameError = 'required' | 'taken' | null;

function useNameCheck(): (name: string, exceptId?: string) => NameError {
  const profiles = useProfilesStore((s) => s.profiles);
  return (name, exceptId) => {
    const key = name.trim().toLocaleLowerCase();
    if (!key) return 'required';
    const taken = profiles.some((p) => p.id !== exceptId && p.name.toLocaleLowerCase() === key);
    return taken ? 'taken' : null;
  };
}

function useNameErrorText(error: NameError): string | null {
  const { t } = useTranslation('layout');
  if (error === 'required') return t('profiles.nameRequired');
  if (error === 'taken') return t('profiles.nameTaken');
  return null;
}

/** Поле имени профиля: общее у создания и переименования. */
function NameInput({
  value,
  error,
  onChange,
  onSubmit,
}: {
  value: string;
  error: NameError;
  onChange: (value: string) => void;
  onSubmit: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  const errorText = useNameErrorText(error);
  return (
    <TextInput
      label={t('profiles.nameLabel')}
      value={value}
      maxLength={PROFILE_NAME_MAX}
      error={errorText}
      onChange={(e) => onChange(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSubmit();
      }}
      data-autofocus
    />
  );
}

function ModalActions({
  submitting,
  onCancel,
  children,
}: {
  submitting: boolean;
  onCancel: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const { t: tCommon } = useTranslation('common');
  return (
    <Group justify="flex-end">
      <Button variant="default" onClick={onCancel} disabled={submitting}>
        {tCommon('cancel')}
      </Button>
      {children}
    </Group>
  );
}

function CreateProfileForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  const profiles = useProfilesStore((s) => s.profiles);
  const create = useProfilesStore((s) => s.create);
  const checkName = useNameCheck();

  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<NameError>(null);
  const [kind, setKind] = useState<NewProfileSource['kind']>('default');
  // Копировать по умолчанию предлагаем активный профиль.
  const [copyFrom, setCopyFrom] = useState<string | null>(
    () => profiles.find((p) => p.active)?.id ?? null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (): Promise<void> => {
    const error = checkName(name);
    setNameError(error);
    if (error) return;
    const source: NewProfileSource =
      kind === 'copy' && copyFrom ? { kind: 'copy', fromId: copyFrom } : { kind: 'default' };
    setSubmitting(true);
    setFailure(null);
    try {
      const id = await create(name.trim(), source);
      onClose();
      onCreated(id);
    } catch (e) {
      setFailure(t('profiles.create.failed', { error: String(e) }));
      setSubmitting(false);
    }
  };

  return (
    <Stack gap="md">
      <NameInput
        value={name}
        error={nameError}
        onChange={(value) => {
          setName(value);
          setNameError(null);
        }}
        onSubmit={() => void submit()}
      />
      <Radio.Group
        label={t('profiles.create.source')}
        value={kind}
        onChange={(value) => setKind(value as NewProfileSource['kind'])}
      >
        <Stack gap="sm" mt="xs">
          <Radio
            value="default"
            label={t('profiles.create.sourceDefault')}
            description={t('profiles.create.sourceDefaultHint')}
          />
          <Radio
            value="copy"
            label={t('profiles.create.sourceCopy')}
            description={t('profiles.create.sourceCopyHint')}
          />
        </Stack>
      </Radio.Group>
      {kind === 'copy' && (
        <Select
          label={t('profiles.create.copyFrom')}
          data={profiles.map((p) => ({ value: p.id, label: p.name }))}
          value={copyFrom}
          onChange={setCopyFrom}
          allowDeselect={false}
        />
      )}
      {failure && (
        <Text size="sm" c="red">
          {failure}
        </Text>
      )}
      <ModalActions submitting={submitting} onCancel={onClose}>
        <Button onClick={() => void submit()} loading={submitting}>
          {t('profiles.create.submit')}
        </Button>
      </ModalActions>
    </Stack>
  );
}

function CreateProfileModal({
  opened,
  formKey,
  onClose,
  onCreated,
}: {
  opened: boolean;
  formKey: number;
  onClose: () => void;
  /** Профиль создан — переключатель сразу переходит на него. */
  onCreated: (id: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  return (
    <Modal opened={opened} onClose={onClose} title={t('profiles.create.title')} centered>
      <CreateProfileForm key={formKey} onClose={onClose} onCreated={onCreated} />
    </Modal>
  );
}

function RenameProfileForm({
  profile,
  onClose,
}: {
  profile: ProfileSummary;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  const { t: tCommon } = useTranslation('common');
  const rename = useProfilesStore((s) => s.rename);
  const checkName = useNameCheck();

  const [name, setName] = useState(profile.name);
  const [nameError, setNameError] = useState<NameError>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (): Promise<void> => {
    const error = checkName(name, profile.id);
    setNameError(error);
    if (error) return;
    setSubmitting(true);
    setFailure(null);
    try {
      await rename(profile.id, name.trim());
      onClose();
    } catch (e) {
      setFailure(t('profiles.rename.failed', { error: String(e) }));
      setSubmitting(false);
    }
  };

  return (
    <Stack gap="md">
      <NameInput
        value={name}
        error={nameError}
        onChange={(value) => {
          setName(value);
          setNameError(null);
        }}
        onSubmit={() => void submit()}
      />
      {failure && (
        <Text size="sm" c="red">
          {failure}
        </Text>
      )}
      <ModalActions submitting={submitting} onCancel={onClose}>
        <Button onClick={() => void submit()} loading={submitting}>
          {tCommon('save')}
        </Button>
      </ModalActions>
    </Stack>
  );
}

function RenameProfileModal({
  opened,
  formKey,
  profile,
  onClose,
}: {
  opened: boolean;
  formKey: number;
  profile: ProfileSummary | null;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  return (
    <Modal opened={opened} onClose={onClose} title={t('profiles.rename.title')} centered>
      {profile && <RenameProfileForm key={formKey} profile={profile} onClose={onClose} />}
    </Modal>
  );
}

function DeleteProfileForm({
  profile,
  onClose,
}: {
  profile: ProfileSummary;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  const { t: tCommon } = useTranslation('common');
  const remove = useProfilesStore((s) => s.remove);
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (): Promise<void> => {
    setSubmitting(true);
    setFailure(null);
    try {
      await remove(profile.id);
      onClose();
    } catch (e) {
      setFailure(t('profiles.delete.failed', { error: String(e) }));
      setSubmitting(false);
    }
  };

  return (
    <Stack gap="md">
      <Text size="sm">
        <Trans
          i18nKey="profiles.delete.body"
          ns="layout"
          values={{ name: profile.name }}
          components={{ b: <b /> }}
        />
      </Text>
      {failure && (
        <Text size="sm" c="red">
          {failure}
        </Text>
      )}
      <ModalActions submitting={submitting} onCancel={onClose}>
        <Button
          color="red"
          leftSection={<IconTrash size={16} />}
          onClick={() => void submit()}
          loading={submitting}
        >
          {tCommon('delete')}
        </Button>
      </ModalActions>
    </Stack>
  );
}

function DeleteProfileModal({
  opened,
  formKey,
  profile,
  onClose,
}: {
  opened: boolean;
  formKey: number;
  profile: ProfileSummary | null;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  return (
    <Modal opened={opened} onClose={onClose} title={t('profiles.delete.title')} centered>
      {profile && <DeleteProfileForm key={formKey} profile={profile} onClose={onClose} />}
    </Modal>
  );
}

export { CreateProfileModal, RenameProfileModal, DeleteProfileModal };
