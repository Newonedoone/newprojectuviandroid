import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Autocomplete, Button, Group, PasswordInput, Stack, TextInput } from '@mantine/core';
import { modelAutocompleteData, type ProviderFormProps } from './shared';

// Форма провайдера kind = 'deepgram' (STT + TTS; свой wire — /v1/listen и
// /v1/speak, заголовок Token; см. main/ai/stt.ts и main/ai/tts/deepgram.ts).
// Особенности против общих форм:
//  - TTS: модель = ГОЛОС (aura-2-*), отдельных полей Voice/Format нет — формат
//    фиксирован wire'ом (linear16 → pcm, форсится при нормализации в main);
//  - STT: своё поле Language вместо общего ModuleExtraFields — семантика другая:
//    пусто = дефолт модели (en), автодетекта НЕТ (общий hint «auto-detect» врал бы);
//  - каталог моделей ПУБЛИЧНЫЙ (ключ не нужен) — подсказки приходят сразу.

function DeepgramForm({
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
  const init = initial?.kind === 'deepgram' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [language, setLanguage] = useState(init?.language ?? '');

  const modelDescription =
    module === 'stt' ? t('form.hints.deepgram.modelStt') : t('form.hints.deepgram.modelTts');

  const canSave = name.trim() !== '' && apiKey.trim() !== '' && model.trim() !== '';

  const submit = (): void => {
    const lang = language.trim();
    onSubmit({
      kind: 'deepgram',
      name: name.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      ...(module === 'stt' && lang ? { language: lang } : {}),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'Deepgram' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.deepgram.apiKey')}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
        disabled={saving}
      />
      <Autocomplete
        label={module === 'tts' ? t('form.voiceModel') : t('form.model')}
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
      {module === 'stt' && (
        <TextInput
          label={t('form.extras.languageLabel')}
          description={t('form.hints.deepgram.language')}
          placeholder="en"
          value={language}
          onChange={(e) => setLanguage(e.currentTarget.value)}
          disabled={saving}
        />
      )}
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

export { DeepgramForm };
