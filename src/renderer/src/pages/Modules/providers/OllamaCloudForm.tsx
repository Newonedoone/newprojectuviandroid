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

// Форма провайдера kind = 'ollama-cloud' (hosted-модели ollama.com, только LLM):
// локальная установка НЕ нужна — обычный Bearer-ключ (ollama.com/settings/keys),
// baseURL фиксирован на стороне main. Поле Model — Autocomplete: их /v1/models
// ПУБЛИЧЕН (без ключа), страница фетчит каталог при выборе kind. Имена моделей —
// облачный каталог БЕЗ суффикса `-cloud` (тот нужен только гибридному режиму
// через локальный ollama). Локальные Ollama / LM Studio — отдельный kind.

function OllamaCloudForm({
  module,
  saving,
  initial,
  modelSuggestions,
  modelsLoading,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'ollama-cloud' ? initial : undefined;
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
      kind: 'ollama-cloud',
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
        placeholder={t('form.namePlaceholder', { brand: 'Ollama Cloud' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.ollamaCloud.apiKey')}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
        disabled={saving}
      />
      <Autocomplete
        label={t('form.model')}
        description={t('form.hints.ollamaCloud.model')}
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

export { OllamaCloudForm };
