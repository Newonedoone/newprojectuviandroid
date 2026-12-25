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

// Форма провайдера kind = 'groq' (console.groq.com) — все три модуля: LLM
// (chat/completions), STT (whisper, multipart), TTS (/audio/speech). baseURL
// фиксирован на стороне main — поля URL нет, нужны только ключ и модель.
// Особенность TTS: Groq синтезирует ТОЛЬКО wav — формат
// зафиксирован (единственный вариант в селекте; main дополнительно форсит wav
// при нормализации). Поле Model — Autocomplete: их GET /models требует ключ
// (onApiKeyInput → страница фетчит с debounce, как у ElevenLabs); для STT/TTS
// подсказки — только пресеты (их /models не размечен по модальностям).

function GroqForm({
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
  const init = initial?.kind === 'groq' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    // Новый провайдер: формат сразу wav (другого Groq не отдаёт).
    init ? extrasFromProvider(init) : { ...DEFAULT_EXTRAS, format: 'wav' },
  );

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'groq',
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
        placeholder={t('form.namePlaceholder', { brand: 'Groq' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.groq.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Живой каталог моделей Groq доступен только с ключом — сообщаем наверх.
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
      <ModuleExtraFields
        module={module}
        values={extras}
        onChange={setExtras}
        disabled={saving}
        // Groq отдаёт только wav — единственный вариант, селект зафиксирован.
        formatOptions={[{ value: 'wav', label: t('form.formats.wavGroq') }]}
        // Голоса — статические подсказки (эндпоинта перечисления у Groq нет).
        voiceSuggestions={voiceSuggestions}
        voicesLoading={voicesLoading}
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

export { GroqForm };
