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
import type { TTSFormat } from '../types';

// Форма провайдера kind = 'xai' (xAI / Grok; LLM + STT + TTS). Особенность wire
// (docs.x.ai): STT (/v1/stt) и TTS (/v1/tts) — MODEL-LESS эндпоинты, параметра
// model у них нет ⇒ поле Model рендерим ТОЛЬКО для LLM (в черновике STT/TTS
// уходит model: ''). У TTS вместо модели — голос (voice_id): Autocomplete общего
// ModuleExtraFields на трубе voice-подсказок (живой список — /v1/tts/voices), и
// формат pcm/mp3/wav (это codec output_format; language адаптер шлёт 'auto').
// Каталоги — по ключу (onApiKeyInput → debounce, как ElevenLabs/Groq).

function XaiForm({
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

  // Форматы TTS xAI: все три наших значения = имена codec их wire. Внутри
  // компонента (не модульная константа) из-за переведённых подписей.
  const xaiFormatOptions: { value: TTSFormat; label: string }[] = [
    { value: 'pcm', label: t('form.formats.pcm') },
    { value: 'mp3', label: t('form.formats.mp3') },
    { value: 'wav', label: t('form.formats.wav') },
  ];

  const init = initial?.kind === 'xai' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  const canSave =
    name.trim() !== '' &&
    apiKey.trim() !== '' &&
    (module !== 'llm' || model.trim() !== '') &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'xai',
      name: name.trim(),
      apiKey: apiKey.trim(),
      // STT/TTS model-less: поля Model в форме нет, шлём пустую строку (контракт).
      model: module === 'llm' ? model.trim() : '',
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'xAI' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.xai.apiKey')}
        required
        value={apiKey}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setApiKey(value);
          // Каталоги xAI (модели LLM, голоса TTS) доступны только с ключом.
          onApiKeyInput?.(value);
        }}
        disabled={saving}
      />
      {module === 'llm' && (
        <Autocomplete
          label={t('form.model')}
          description={t('form.hints.xai.model')}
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
      {/* TTS: голос вместо модели (model-less) — Autocomplete общего компонента
          на voice-подсказках + формат pcm/mp3/wav; LLM/STT — стандартные поля. */}
      <ModuleExtraFields
        module={module}
        values={extras}
        onChange={setExtras}
        disabled={saving}
        formatOptions={xaiFormatOptions}
        voiceSuggestions={voiceSuggestions}
        voicesLoading={voicesLoading}
        voiceDescription={t('form.hints.xai.voice')}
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

export { XaiForm };
