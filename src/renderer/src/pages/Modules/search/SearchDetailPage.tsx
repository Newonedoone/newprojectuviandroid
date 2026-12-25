import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
  Title,
  Tooltip,
  ScrollArea,
} from '@mantine/core';
import { IconChevronLeft, IconPlus } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSearchStore } from '@renderer/store/useSearchStore';
import { SEARCH_PROVIDER_KIND_LABELS } from './meta';
import { SEARCH_PROVIDER_FORMS } from './forms/registry';
import { SearchProviderCard } from './SearchProviderCard';
import type { SearchProviderConfig, SearchProviderDraft, SearchProviderKind } from './types';

// Детальная страница раздела Web Search (роут /modules/search): Back + заголовок,
// селект провайдера + Add (модалка с формой kind), список добавленных провайдеров с
// «Use this»/удалением; клик по карточке — та же модалка в режиме редактирования
// (kind зафиксирован — форма провайдера). Отдельный компонент от
// ModuleDetail — другой домен (`search`). Бесплатного дефолта нет: без выбранного
// провайдера веб-поиск неактивен (web_search вернёт «настройте провайдера»).

// Первый пункт выбирается по умолчанию. Для Ollama, MiniMax и xAI подходят
// те же ключи, что и в Modules. Для собственного сервера есть SearXNG.
const SEARCH_KINDS: SearchProviderKind[] = [
  'brave',
  'tavily',
  'firecrawl',
  'ollama',
  'minimax',
  'xai',
  'searxng',
];

function SearchDetailPage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `modules` (searchMeta.*/search.*/detail.*);
  // подписи kind'ов — бренды (не переводятся), ошибка из стора — динамика.
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const navigate = useNavigate();

  const settings = useSearchStore((s) => s.settings);
  const loading = useSearchStore((s) => s.loading);
  const error = useSearchStore((s) => s.error);
  const saving = useSearchStore((s) => s.saving);
  const deletingIds = useSearchStore((s) => s.deletingIds);
  const refresh = useSearchStore((s) => s.refresh);
  const clearError = useSearchStore((s) => s.clearError);
  const addProvider = useSearchStore((s) => s.addProvider);
  const updateProvider = useSearchStore((s) => s.updateProvider);
  const removeProvider = useSearchStore((s) => s.removeProvider);
  const selectProvider = useSearchStore((s) => s.selectProvider);

  const [kind, setKind] = useState<SearchProviderKind>('brave');
  // Модалка add/edit: `editing` = null → добавление (форма по селекту kind), иначе —
  // редактирование этого провайдера (форма по его kind, клик по карточке).
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SearchProviderConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SearchProviderConfig | null>(null);

  useEffect(() => {
    if (settings === null) void refresh();
  }, [settings, refresh]);

  // Сбросить ошибку при заходе на страницу (error глобален на стор).
  useEffect(() => {
    clearError();
  }, [clearError]);

  const kindOptions = useMemo(
    () => SEARCH_KINDS.map((k) => ({ value: k, label: SEARCH_PROVIDER_KIND_LABELS[k] })),
    [],
  );

  // Форма модалки: при редактировании — по kind провайдера, при добавлении — по селекту.
  const editorKind = editing?.kind ?? kind;
  const FormComponent = SEARCH_PROVIDER_FORMS[editorKind];

  const openAdd = (): void => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = (provider: SearchProviderConfig): void => {
    setEditing(provider);
    setEditorOpen(true);
  };

  const handleSubmit = async (draft: SearchProviderDraft): Promise<void> => {
    try {
      if (editing) {
        await updateProvider(editing.id, draft);
      } else {
        await addProvider(draft);
      }
      setEditorOpen(false);
    } catch {
      // Ошибку показывает стор (error); модалку оставляем открытой.
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    await removeProvider(id);
  };

  return (
    // Колонка в высоту рабочей области, список провайдеров забирает остаток через flex: 1
    // (схема — pages/Modules/index.tsx): над списком плавают плашка ошибки и заметка
    // «No active provider», фиксированный calc(100dvh - Npx) их не учитывал.
    <Stack p="md" gap="md" h="calc(100dvh - var(--app-shell-header-height, 50px))">
      {/* Шапка: Back + заголовок + тех-пояснение */}
      <Group gap="sm" align="center">
        <Tooltip label={t('detail.back')}>
          <ActionIcon
            variant="default"
            color="gray"
            onClick={() => navigate('/modules')}
            aria-label={t('detail.back')}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
        </Tooltip>
        <Title order={3}>{t('searchMeta.title')}</Title>
      </Group>
      <Title order={4}>{t('search.subtitle')}</Title>

      {error && (
        <Alert color="red" variant="light">
          {error}
        </Alert>
      )}

      {/* Выбор провайдера + добавление */}
      <Group align="flex-end" gap="sm">
        <Select
          label={t('detail.providerType')}
          data={kindOptions}
          value={kind}
          onChange={(value) => value && setKind(value as SearchProviderKind)}
          allowDeselect={false}
          w={400}
        />
        <Button leftSection={<IconPlus size={16} />} onClick={openAdd}>
          {tCommon('add')}
        </Button>
      </Group>

      {/* Список добавленных провайдеров */}
      {loading && !settings ? (
        <Group justify="center" py="xl">
          <Loader />
        </Group>
      ) : settings && settings.providers.length > 0 ? (
        <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
          {!settings.selectedId && (
            <Text size="sm" c="dimmed">
              {t('search.noActive')}
            </Text>
          )}

          <ScrollArea style={{ flex: 1, minHeight: 0 }}>
            <Stack gap="sm">
              {settings.providers.map((provider) => (
                <SearchProviderCard
                  key={provider.id}
                  provider={provider}
                  active={provider.id === settings.selectedId}
                  deleting={deletingIds.includes(provider.id)}
                  onEdit={() => openEdit(provider)}
                  onUse={() => void selectProvider(provider.id)}
                  onDelete={() => setDeleteTarget(provider)}
                />
              ))}
            </Stack>
          </ScrollArea>
        </Stack>
      ) : (
        <Text c="dimmed" py="md">
          {t('search.empty')}
        </Text>
      )}

      {/* Модалка add/edit — форма kind добавляемого/редактируемого провайдера */}
      <Modal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={t(editing ? 'detail.editTitle' : 'detail.addTitle', {
          kind: SEARCH_PROVIDER_KIND_LABELS[editorKind],
        })}
        closeOnClickOutside={!saving}
        closeOnEscape={!saving}
      >
        <FormComponent
          key={editing?.id ?? 'new'}
          saving={saving}
          initial={editing ?? undefined}
          onSubmit={(draft) => void handleSubmit(draft)}
          onCancel={() => setEditorOpen(false)}
        />
      </Modal>

      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={t('detail.deleteTitle')}
      >
        <Stack>
          <Text size="sm">{t('detail.deleteConfirm', { name: deleteTarget?.name ?? '' })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteTarget(null)}>
              {tCommon('cancel')}
            </Button>
            <Button color="red" onClick={() => void confirmDelete()}>
              {tCommon('delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export { SearchDetailPage };
