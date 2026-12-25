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

// Форма провайдера kind = 'local' («Local (OpenAI-compatible)»): локальный
// сервер со СТРОГО OpenAI-совместимым API — других форматов адаптеры не умеют,
// поэтому подпись kind и подсказка baseURL называют ожидаемый эндпоинт модуля
// и примеры серверов. Ключ необязательный.

// Ожидаемый OpenAI-эндпоинт по модулю + примеры совместимых локальных серверов.
const BASE_URL_HINTS: Record<string, string> = {
  stt: 'OpenAI-compatible server exposing /audio/transcriptions — e.g. speaches (faster-whisper), whisper.cpp server, LocalAI.',
  llm: 'OpenAI-compatible server exposing /chat/completions — e.g. llama.cpp server, vLLM, LocalAI.',
  tts: 'OpenAI-compatible server exposing /audio/speech — e.g. Kokoro-FastAPI, openedai-speech, LocalAI.',
};

function LocalForm({
  module,
  saving,
  initial,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'local' ? initial : undefined;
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
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    const key = apiKey.trim();
    onSubmit({
      kind: 'local',
      name: name.trim(),
      baseURL: baseURL.trim(),
      model: model.trim(),
      ...(key ? { apiKey: key } : {}),
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholderLocal')}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <TextInput
        label={t('form.baseUrl')}
        description={BASE_URL_HINTS[module]}
        placeholder="http://localhost:11434/v1"
        required
        value={baseURL}
        onChange={(e) => setBaseURL(e.currentTarget.value)}
        disabled={saving}
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.local.apiKey')}
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
        disabled={saving}
      />
      <TextInput
        label={t('form.model')}
        placeholder="model-name"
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

export { LocalForm };
