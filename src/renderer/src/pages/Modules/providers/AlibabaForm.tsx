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

// Форма провайдера kind = 'alibaba' (LLM + STT + TTS): Alibaba Cloud Model
// Studio / DashScope international, baseURL фиксирован на стороне main — нужны
// только ключ и модель. Ключ подходит из ЛЮБОГО из двух кабинетов (Model Studio
// на alibabacloud.com или qwencloud.com). Каталог /models требует ключа, список смешанный (все
// модальности вперемешку), на модули его срезает main. TTS: голоса — статические
// пресеты (эндпоинта перечисления нет), формат фиксирован wire'ом (PCM 24 кГц) —
// селект с единственным вариантом, main форсит 'pcm' (приём Groq/Deepgram).

function AlibabaForm({
  module,
  saving,
  initial,
  modelSuggestions,
  modelsLoading,
  voiceSuggestions,
  voicesLoading,
  onApiKeyInput,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'alibaba' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  const modelDescription =
    module === 'stt'
      ? t('form.hints.alibaba.modelStt')
      : module === 'tts'
        ? t('form.hints.alibaba.modelTts')
        : t('form.hints.alibaba.modelLlm');

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'alibaba',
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
        placeholder={t('form.namePlaceholder', { brand: 'Alibaba Cloud' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.alibaba.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Живой каталог моделей DashScope доступен только с ключом — сообщаем наверх.
          onApiKeyInput?.(value);
        }}
        disabled={saving}
      />
      <Autocomplete
        label={t('form.model')}
        description={modelDescription}
        required
        value={model}
        onChange={setModel}
        data={modelAutocompleteData(modelSuggestions)}
        clearable
        maxDropdownHeight={280}
        loading={modelsLoading}
        disabled={saving}
      />
      <ModuleExtraFields
        module={module}
        values={extras}
        onChange={setExtras}
        disabled={saving}
        voiceSuggestions={voiceSuggestions}
        voicesLoading={voicesLoading}
        formatOptions={[{ value: 'pcm', label: t('form.formats.pcm') }]}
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

export { AlibabaForm };
