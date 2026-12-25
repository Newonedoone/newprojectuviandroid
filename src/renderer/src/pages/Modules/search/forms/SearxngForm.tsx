import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Group, Stack, TextInput } from '@mantine/core';
import type { SearchProviderFormProps } from './shared';

// Форма SearXNG: self-hosted-инстанс — нужен только baseURL (ключ не требуется).
// JSON-вывод должен быть включён в настройках инстанса (search.formats).

function SearxngForm({
  saving,
  initial,
  onSubmit,
  onCancel,
}: SearchProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'searxng' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [baseURL, setBaseURL] = useState(init?.baseURL ?? '');

  const canSave = name.trim() !== '' && baseURL.trim() !== '';
  const submit = (): void =>
    onSubmit({ kind: 'searxng', name: name.trim(), baseURL: baseURL.trim() });

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'SearXNG' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <TextInput
        label={t('form.instanceUrl')}
        placeholder="http://localhost:8080"
        description={t('form.searchHints.searxng')}
        required
        value={baseURL}
        onChange={(e) => setBaseURL(e.currentTarget.value)}
        disabled={saving}
      />
      <Group justify="flex-end" mt="xs">
        <Button variant="default" onClick={onCancel} disabled={saving}>
          {tCommon('cancel')}
        </Button>
        <Button onClick={submit} loading={saving} disabled={!canSave}>
          {tCommon('save')}
        </Button>
      </Group>
    </Stack>
  );
}

export { SearxngForm };
