import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Group, PasswordInput, Stack, TextInput } from '@mantine/core';
import type { SearchProviderFormProps } from './shared';

// Форма провайдера поиска xAI (agentic search): НЕ классический
// search API — модель xAI сама ведёт поисковый цикл через Responses API +
// server-side тул web_search и возвращает ответ с цитатами. Поэтому кроме ключа
// (тот же, что у kind xai в Modules) есть поле Model — какая модель ищет.
// Биллинг: токены модели + $0.005 за успешный вызов поиска (0..N за запрос).

// При смене модели проверить поддержку инструмента web_search.
const DEFAULT_MODEL = 'grok-4.20-non-reasoning';

function XaiSearchForm({
  saving,
  initial,
  onSubmit,
  onCancel,
}: SearchProviderFormProps): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const init = initial?.kind === 'xai' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');
  const [model, setModel] = useState(init?.model ?? DEFAULT_MODEL);

  const canSave = name.trim() !== '' && apiKey.trim() !== '' && model.trim() !== '';
  const submit = (): void =>
    onSubmit({ kind: 'xai', name: name.trim(), apiKey: apiKey.trim(), model: model.trim() });

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: 'xAI Search' })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t('form.searchHints.xai')}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
        disabled={saving}
      />
      <TextInput
        label={t('form.model')}
        description={t('form.xaiSearchModel')}
        required
        value={model}
        onChange={(e) => setModel(e.currentTarget.value)}
        disabled={saving}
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

export { XaiSearchForm };
