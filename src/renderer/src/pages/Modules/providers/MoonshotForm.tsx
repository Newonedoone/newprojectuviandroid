import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Autocomplete, Button, Group, PasswordInput, Stack, TextInput } from '@mantine/core';
import { ModuleExtraFields } from './ModuleExtraFields';
import {
  DEFAULT_EXTRAS,
  buildModuleExtras,
  extrasFromProvider,
  extrasValid,
  modelAutocompleteData,
  type ExtraValues,
  type ProviderFormProps,
} from './shared';

// Форма провайдера kind = 'moonshot' (Moonshot AI / Kimi; только LLM):
// OpenAI-совместимый, baseURL фиксирован на стороне main — МЕЖДУНАРОДНАЯ
// платформа platform.moonshot.ai (не .cn: там отдельные аккаунты и ключи).
// Указываем явный идентификатор модели, поскольку алиаса kimi-latest нет.
// Живой каталог по ключу (onApiKeyInput → debounce).

function MoonshotForm({
  module,
  saving,
  initial,
  modelSuggestions,
  modelsLoading,
  onApiKeyInput,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'moonshot' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'moonshot',
      name: name.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'Kimi' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.moonshot.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Живой каталог моделей Moonshot доступен только с ключом — сообщаем наверх.
          onApiKeyInput?.(value);
        }}
        disabled={saving}
      />
      <Autocomplete
        label={t('form.model')}
        required
        value={model}
        onChange={setModel}
        data={modelAutocompleteData(modelSuggestions)}
        clearable
        maxDropdownHeight={280}
        loading={modelsLoading}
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

export { MoonshotForm };
