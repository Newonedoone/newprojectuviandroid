import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Autocomplete, Button, Group, Stack, TextInput } from '@mantine/core';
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

// Форма провайдера kind = 'ollama-lmstudio' («Ollama / LM Studio Local», только
// LLM): единый kind для обоих локальных серверов — оба поднимают OpenAI-совместимый
// эндпоинт, разница только в порте (ollama — 11434, LM Studio — 1234). Ключа нет
// (локальные серверы его не проверяют). Поле Model — Autocomplete с ЖИВЫМ списком
// установленных моделей: baseURL сообщается наверх (onCatalogHint), страница
// фетчит {baseURL}/models с debounce. Generic kind `local` остаётся для прочих
// локальных серверов.

const OLLAMA_DEFAULT_URL = 'http://localhost:11434/v1';
const LMSTUDIO_DEFAULT_URL = 'http://localhost:1234/v1';

function OllamaLmStudioForm({
  module,
  saving,
  initial,
  modelSuggestions,
  modelsLoading,
  onCatalogHint,
  onSubmit,
  onCancel,
}: ProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'ollama-lmstudio' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [baseURL, setBaseURL] = useState(init?.baseURL ?? OLLAMA_DEFAULT_URL);
  const [model, setModel] = useState(init?.model ?? '');
  const [extras, setExtras] = useState<ExtraValues>(
    init ? extrasFromProvider(init) : DEFAULT_EXTRAS,
  );

  // Живой список установленных моделей — сразу для дефолтного/сохранённого URL
  // (сервер локальный, фетч дешёвый; не отвечает — придут пустые подсказки).
  // Дальнейшие правки URL сообщает onChange инпута (страница debounce'ит).
  useEffect(() => {
    onCatalogHint?.(baseURL);
    // Только на маунте формы — живой ввод идёт через onChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canSave =
    name.trim() !== '' &&
    baseURL.trim() !== '' &&
    model.trim() !== '' &&
    extrasValid(module, extras);

  const submit = (): void => {
    onSubmit({
      kind: 'ollama-lmstudio',
      name: name.trim(),
      baseURL: baseURL.trim(),
      model: model.trim(),
      ...buildModuleExtras(module, extras),
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholderLocalOllama')}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <TextInput
        label={t('form.baseUrl')}
        description={`Ollama: ${OLLAMA_DEFAULT_URL} · LM Studio: ${LMSTUDIO_DEFAULT_URL}`}
        required
        value={baseURL}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setBaseURL(value);
          // Список установленных моделей живёт на самом сервере — сообщаем URL наверх.
          onCatalogHint?.(value);
        }}
        disabled={saving}
      />
      <Autocomplete
        label={t('form.model')}
        description={t('form.hints.ollamaLmstudio.model')}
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

export { OllamaLmStudioForm };
