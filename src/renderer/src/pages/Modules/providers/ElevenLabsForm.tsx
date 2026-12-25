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

// Форма провайдера kind = 'elevenlabs' для TTS И STT: обращение нативное через
// net.fetch (без SDK), baseURL/заголовки знает адаптер — поля URL нет. Нужны ключ
// (`xi-api-key`) и Model (`model_id`). Доп-поля даёт общий ModuleExtraFields по
// модулю: TTS → Voice (`voice_id`) + Format (pcm/mp3), STT → Language (`language_code`).
// Подпись поля Model тоже зависит от модуля (scribe_* для STT, eleven_* для TTS).
// Поле Model — Autocomplete: пресеты сразу, живой каталог TTS
// подтягивается по ключу (onApiKeyInput → страница фетчит с debounce; /v1/models
// ElevenLabs требует ключ).

function ElevenLabsForm({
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
  const init = initial?.kind === 'elevenlabs' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  // STT (Scribe) и TTS используют РАЗНЫЕ семейства model_id — подсказываем нужное.
  // Примеры конкретных моделей не хардкодим (устаревают) — они в подсказках
  // Autocomplete (PRESETS в main/modules/model-catalog.ts).
  const modelDescription =
    module === 'stt' ? t('form.hints.elevenlabs.modelStt') : t('form.hints.elevenlabs.modelTts');

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'elevenlabs',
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
        placeholder={t('form.namePlaceholder', { brand: 'ElevenLabs' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Каталог моделей ElevenLabs доступен только с ключом — сообщаем наверх.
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
      {/* TTS: Voice — Autocomplete по библиотеке голосов аккаунта (/v1/voices,
          по ключу; voice_id — хэши, в дропдауне имена через renderOption). */}
      <ModuleExtraFields
        module={module}
        values={extras}
        onChange={setExtras}
        disabled={saving}
        voiceSuggestions={voiceSuggestions}
        voicesLoading={voicesLoading}
        voiceDescription={t('form.hints.elevenlabs.voice')}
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

export { ElevenLabsForm };
