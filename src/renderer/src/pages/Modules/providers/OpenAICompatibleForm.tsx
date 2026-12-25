import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Group, PasswordInput, Stack, TextInput } from '@mantine/core';
import { ModuleExtraFields } from './ModuleExtraFields';
import {
  DEFAULT_EXTRAS,
  buildModuleExtras,
  extrasFromProvider,
  extrasValid,
  type ExtraValues,
  type ProviderFormProps,
} from './shared';

// Форма провайдера kind = 'openai-compatible' (generic OpenAI-совместимый
// эндпоинт): свой baseURL + обязательный ключ. Отдельный компонент на kind —
// чтобы не строить мега-форму с условиями (требование задачи).

function OpenAICompatibleForm({
  module,
  saving,
  initial,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'openai-compatible' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [baseURL, setBaseURL] = useState(init?.baseURL ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  const canSave =
    name.trim() !== '' &&
    baseURL.trim() !== '' &&
    apiKey.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'openai-compatible',
      name: name.trim(),
      baseURL: baseURL.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholderGeneric')}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <TextInput
        label={t('form.baseUrl')}
        placeholder="https://api.example.com/v1"
        required
        value={baseURL}
        onChange={(e) => setBaseURL(e.currentTarget.value)}
        disabled={saving}
      />
      <PasswordInput
        label={t('form.apiKey')}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
        disabled={saving}
      />
      <TextInput
        label={t('form.model')}
        placeholder="provider/model-name"
        required
        value={model}
        onChange={(e) => setModel(e.currentTarget.value)}
        disabled={saving}
      />
      <ModuleExtraFields module={module} values={extras} onChange={setExtras} disabled={saving} />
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

export { OpenAICompatibleForm };
