import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Autocomplete,
  Button,
  Group,
  PasswordInput,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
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

// Форма провайдера kind = 'opencode' (opencode.ai, только LLM): OpenAI-совместимый,
// обычный API-ключ (вход opencode.ai/auth → ключ в консоли). Один kind на оба
// плана: Go (подписка, свой каталог моделей) и Zen (pay-per-request) — план
// выбирает baseURL на стороне main И каталог подсказок: смена плана сообщается
// наверх (onCatalogHint), страница перезапрашивает /v1/models нужного плана
// (эндпоинты публичные, ключ для списка не нужен).

type OpenCodePlan = 'go' | 'zen';

function OpenCodeForm({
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
  const init = initial?.kind === 'opencode' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [plan, setPlan] = useState<OpenCodePlan>(init?.plan ?? 'go');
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
      kind: 'opencode',
      plan,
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
        placeholder={t('form.namePlaceholder', { brand: 'OpenCode' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <div>
        <Text size="sm" fw={500} mb={4}>
          {t('form.plan')}
        </Text>
        <SegmentedControl
          fullWidth
          data={[
            { value: 'go', label: 'Go' },
            { value: 'zen', label: 'Zen' },
          ]}
          value={plan}
          onChange={(value) => {
            const next = value === 'zen' ? 'zen' : 'go';
            setPlan(next);
            // У планов разные каталоги моделей — просим страницу перефетчить.
            onCatalogHint?.(next);
          }}
          disabled={saving}
        />
      </div>
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.hints.opencode.apiKey')}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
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

export { OpenCodeForm };
