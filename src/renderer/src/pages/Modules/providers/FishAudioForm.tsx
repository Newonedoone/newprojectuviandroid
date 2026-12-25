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

// Форма провайдера kind = 'fishaudio' (STT + TTS; свой wire — /v1/tts и /v1/asr,
// Bearer; см. main/ai/stt.ts и main/ai/tts/fishaudio.ts). Особенности:
//  - TTS: Model — фиксированные бэкенд-модели (s2.1-pro-free бесплатна; живого
//    каталога нет — статические пресеты), голос — reference_id из маркетплейса
//    fish.audio (Autocomplete по ключу: Suggested = голоса аккаунта, All voices =
//    публичный топ; id — хэши, имена рисует renderOption), Format фиксирован
//    wire'ом (pcm 24 кГц, форсится при нормализации в main);
//  - STT: эндпоинт MODEL-LESS — поля Model нет вовсе (как у xAI STT), только
//    Language через общий ModuleExtraFields (пусто = автодетект — generic-hint
//    честен).

function FishAudioForm({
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
  const init = initial?.kind === 'fishaudio' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    (module !== 'tts' || model.trim() !== '') &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'fishaudio',
      name: name.trim(),
      apiKey: apiKey.trim(),
      // STT model-less: поля Model в UI нет, main хранит пустую строку.
      model: module === 'tts' ? model.trim() : '',
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'Fish Audio' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.fishaudio.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Каталог голосов Fish Audio доступен только с ключом — сообщаем наверх.
          onApiKeyInput?.(value);
        }}
        disabled={saving}
      />
      {module === 'tts' && (
        <Autocomplete
          label={t('form.model')}
          description={t('form.hints.fishaudio.modelTts')}
          required
          value={model}
          onChange={setModel}
          data={modelAutocompleteData(modelSuggestions)}
          clearable
          maxDropdownHeight={280}
          loading={modelsLoading}
          disabled={saving}
        />
      )}
      <ModuleExtraFields
        module={module}
        values={extras}
        onChange={setExtras}
        disabled={saving}
        voiceSuggestions={voiceSuggestions}
        voicesLoading={voicesLoading}
        voiceDescription={t('form.hints.fishaudio.voice')}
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

export { FishAudioForm };
