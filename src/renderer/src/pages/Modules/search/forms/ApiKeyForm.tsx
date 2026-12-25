import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Group, PasswordInput, Stack, TextInput } from '@mantine/core';
import { SEARCH_PROVIDER_KIND_LABELS } from '../meta';
import type { SearchProviderFormProps } from './shared';

// Форма провайдера поиска с авторизацией по API-ключу: Brave / Tavily / Firecrawl /
// Ollama / MiniMax. Все структурно идентичны (name + apiKey, различаются только
// подписями), поэтому одна параметризованная форма вместо копий — конкретный
// провайдер задаётся пропом `kind` (реестр форм проставляет литерал). Отдельные
// формы: SearXNG (baseURL, не ключ) и xAI (ключ + model agentic-поиска).

type ApiKeyKind = 'brave' | 'tavily' | 'firecrawl' | 'ollama' | 'minimax';

function ApiKeyForm({
  kind,
  saving,
  initial,
  onSubmit,
  onCancel,
}: SearchProviderFormProps & { kind: ApiKeyKind }): React.JSX.Element {
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  // Режим редактирования: префилл из сохранённого провайдера. Исключаем kind'ы со
  // своими формами (searxng — baseURL, xai — model) — у остальных общий name + apiKey.
  const init =
    initial && initial.kind !== 'searxng' && initial.kind !== 'xai' ? initial : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [apiKey, setApiKey] = useState(init?.apiKey ?? '');

  const canSave = name.trim() !== '' && apiKey.trim() !== '';
  const submit = (): void => onSubmit({ kind, name: name.trim(), apiKey: apiKey.trim() });

  return (
    <Stack gap="sm">
      <TextInput
        label={t('form.name')}
        placeholder={t('form.namePlaceholder', { brand: SEARCH_PROVIDER_KIND_LABELS[kind] })}
        required
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        disabled={saving}
        data-autofocus
      />
      <PasswordInput
        label={t('form.apiKey')}
        description={t(`form.searchHints.${kind}`)}
        required
        value={apiKey}
        onChange={(e) => setApiKey(e.currentTarget.value)}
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

export { ApiKeyForm };
