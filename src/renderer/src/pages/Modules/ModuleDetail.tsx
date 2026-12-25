import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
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
import { useModulesStore } from '@renderer/store/useModulesStore';
import {
  API_KEY_FETCH_DEBOUNCE_MS,
  API_KEY_MIN_LENGTH,
  KINDS_BY_MODULE,
  PROVIDER_KIND_LABELS,
  catalogNeedsApiKey,
  hasModelCatalog,
} from './meta';
import { useKindOptions } from './kind-options';
import { PROVIDER_FORMS } from './providers/registry';
import { ProviderCard } from './ProviderCard';
import type { ModuleId, ProviderConfig, ProviderDraft, ProviderKind } from './types';

function isModuleId(value: string | undefined): value is ModuleId {
  return value === 'stt' || value === 'llm' || value === 'tts';
}

// Подсказки голосов TTS. Для ElevenLabs, xAI и Fish Audio нужен ключ
// (debounce как у каталога моделей), openai/groq/alibaba/gemini — статические
// пресеты, приходят сразу.
const VOICE_KINDS = [
  'elevenlabs',
  'groq',
  'xai',
  'openai',
  'alibaba',
  'fishaudio',
  'gemini',
] as const;
type VoiceKind = (typeof VOICE_KINDS)[number];

function hasVoiceCatalog(kind: ProviderKind): kind is VoiceKind {
  return (VOICE_KINDS as readonly string[]).includes(kind);
}

const KEY_GATED_VOICE_KINDS: readonly ProviderKind[] = ['elevenlabs', 'xai', 'fishaudio'];

// Детальная страница модуля: Back + заголовок, селект способа подключения +
// Add (открывает модалку с формой выбранного kind), ниже — список добавленных
// провайдеров с «Use this»/удалением; клик по карточке — та же модалка в режиме
// редактирования (kind при этом зафиксирован — форма провайдера).
// Конфиг живёт в useModulesStore (IPC `modules:`). Без выбранного провайдера
// модуль неактивен (явная подсказка).
function ModuleDetail(): React.JSX.Element {
  // Тексты — i18n-неймспейс `modules` (detail.*); подписи kind'ов —
  // бренды (не переводятся), ошибка из стора — динамика.
  const { t } = useTranslation('modules');
  const { t: tCommon } = useTranslation('common');
  const { moduleId } = useParams<{ moduleId: string }>();
  const navigate = useNavigate();

  const modules = useModulesStore((s) => s.modules);
  const loading = useModulesStore((s) => s.loading);
  const error = useModulesStore((s) => s.error);
  const saving = useModulesStore((s) => s.saving);
  const deletingIds = useModulesStore((s) => s.deletingIds);
  const refresh = useModulesStore((s) => s.refresh);
  const clearError = useModulesStore((s) => s.clearError);
  const addProvider = useModulesStore((s) => s.addProvider);
  const updateProvider = useModulesStore((s) => s.updateProvider);
  const removeProvider = useModulesStore((s) => s.removeProvider);
  const selectProvider = useModulesStore((s) => s.selectProvider);
  const suggestionsMap = useModulesStore((s) => s.modelSuggestions);
  const suggestionsLoading = useModulesStore((s) => s.modelSuggestionsLoading);
  const loadModelSuggestions = useModulesStore((s) => s.loadModelSuggestions);
  const voiceSuggestionsMap = useModulesStore((s) => s.voiceSuggestions);
  const voiceSuggestionsLoading = useModulesStore((s) => s.voiceSuggestionsLoading);
  const loadVoiceSuggestions = useModulesStore((s) => s.loadVoiceSuggestions);

  // null = пользователь ещё не выбирал — дефолт селекта берётся из первого
  // пункта курируемого списка текущего модуля (см. KINDS_BY_MODULE).
  const [kind, setKind] = useState<ProviderKind | null>(null);
  // Модалка add/edit: `editing` = null → добавление (форма по селекту kind), иначе —
  // редактирование этого провайдера (форма по его kind, клик по карточке).
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProviderConfig | null>(null);

  useEffect(() => {
    if (modules === null) void refresh();
  }, [modules, refresh]);

  // Сбросить чужую ошибку при заходе/смене модуля (error глобален на раздел).
  useEffect(() => {
    clearError();
  }, [moduleId, clearError]);

  const valid = isModuleId(moduleId);
  const config = valid && modules ? modules[moduleId] : null;

  // Доступные для текущего модуля способы подключения (ссылка стабильна на модуль).
  const kinds = valid ? KINDS_BY_MODULE[moduleId] : KINDS_BY_MODULE.tts;
  // Выбранный kind мог стать недоступен после навигации между модулями (напр. был
  // ollama-cloud под LLM, ушли на STT) — как и до первого выбора, показываем
  // первый пункт курируемого списка модуля.
  const effectiveKind = kind && kinds.includes(kind) ? kind : kinds[0];

  // Загружаем варианты для текущего модуля и провайдера. Если для доступа
  // к каталогу нужен ключ, сначала показываем встроенные подсказки.
  useEffect(() => {
    if (valid && hasModelCatalog(effectiveKind)) {
      void loadModelSuggestions(moduleId as ModuleId, effectiveKind);
    }
  }, [valid, moduleId, effectiveKind, loadModelSuggestions]);

  // Списки голосов по ключу дополняем после ввода ключа в форме.
  useEffect(() => {
    if (valid && moduleId === 'tts' && hasVoiceCatalog(effectiveKind)) {
      void loadVoiceSuggestions(effectiveKind);
    }
  }, [valid, moduleId, effectiveKind, loadVoiceSuggestions]);

  // В модальном окне открыта одна форма. Один таймер откладывает запросы
  // при вводе ключа или адреса сервера. При уходе со страницы отменяем его.
  const apiKeyFetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (apiKeyFetchTimer.current) clearTimeout(apiKeyFetchTimer.current);
    };
  }, []);

  // Пометка о бесплатном доступе зависит от выбранного модуля.
  const kindOptions = useKindOptions(valid ? moduleId : 'tts', kinds);

  if (!valid) {
    return (
      <Stack p="md">
        <Button variant="default" onClick={() => navigate('/modules')}>
          {t('detail.backToModules')}
        </Button>
        <Text c="dimmed">{t('detail.unknown')}</Text>
      </Stack>
    );
  }

  // Форма модалки: при редактировании — по kind провайдера, при добавлении — по селекту.
  const editorKind = editing?.kind ?? effectiveKind;
  const FormComponent = PROVIDER_FORMS[editorKind];

  const openAdd = (): void => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = (provider: ProviderConfig): void => {
    setEditing(provider);
    setEditorOpen(true);
    // При редактировании сразу доступны сохранённый ключ и параметры
    // каталога — план OpenCode или адрес локального сервера.
    if (hasModelCatalog(provider.kind)) {
      const apiKey = 'apiKey' in provider ? provider.apiKey : undefined;
      const extra =
        provider.kind === 'opencode'
          ? provider.plan
          : provider.kind === 'ollama-lmstudio'
            ? provider.baseURL
            : undefined;
      void loadModelSuggestions(moduleId, provider.kind, apiKey, extra);
    }
    // Для голосов также используем сохранённый ключ, если он есть.
    if (moduleId === 'tts' && hasVoiceCatalog(provider.kind)) {
      void loadVoiceSuggestions(provider.kind, 'apiKey' in provider ? provider.apiKey : undefined);
    }
  };

  // Живой ввод ключа в формах с key-gated каталогами: как только ключ похож на
  // настоящий — подтягиваем живой каталог моделей и/или голосов (с debounce,
  // таймер общий — в модалке активна одна форма).
  const handleApiKeyInput = (apiKey: string): void => {
    const kind = editorKind;
    const wantModels = hasModelCatalog(kind) && catalogNeedsApiKey(kind);
    const wantVoices =
      moduleId === 'tts' && hasVoiceCatalog(kind) && KEY_GATED_VOICE_KINDS.includes(kind);
    if (!wantModels && !wantVoices) return;
    if (apiKeyFetchTimer.current) clearTimeout(apiKeyFetchTimer.current);
    const trimmed = apiKey.trim();
    if (trimmed.length < API_KEY_MIN_LENGTH) return;
    apiKeyFetchTimer.current = setTimeout(() => {
      if (wantModels) void loadModelSuggestions(moduleId, kind, trimmed);
      if (wantVoices) void loadVoiceSuggestions(kind, trimmed);
    }, API_KEY_FETCH_DEBOUNCE_MS);
  };

  // Kind-зависимая подсказка каталогу: OpenCode сообщает план (каталоги
  // Go/Zen разные — фетчим сразу, эндпоинт публичный), Ollama / LM Studio Local —
  // baseURL сервера (живой ввод → debounce, как у ключа; таймер общий — в модалке
  // активна одна форма).
  const handleCatalogHint = (hint: string): void => {
    if (editorKind === 'opencode') {
      void loadModelSuggestions(moduleId, 'opencode', undefined, hint);
      return;
    }
    if (editorKind === 'ollama-lmstudio') {
      if (apiKeyFetchTimer.current) clearTimeout(apiKeyFetchTimer.current);
      const trimmed = hint.trim();
      if (trimmed === '') return;
      apiKeyFetchTimer.current = setTimeout(() => {
        void loadModelSuggestions(moduleId, 'ollama-lmstudio', undefined, trimmed);
      }, API_KEY_FETCH_DEBOUNCE_MS);
    }
  };

  const handleSubmit = async (draft: ProviderDraft): Promise<void> => {
    try {
      if (editing) {
        await updateProvider(moduleId, editing.id, draft);
      } else {
        await addProvider(moduleId, draft);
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
    await removeProvider(moduleId, id);
  };

  return (
    // Колонка в высоту рабочей области, список провайдеров забирает остаток через flex: 1
    // (схема — pages/Modules/index.tsx): над списком плавают плашка ошибки и заметка
    // «No active provider», фиксированный calc(100dvh - Npx) их не учитывал.
    <Stack p="md" gap="md" h="calc(100dvh - var(--app-shell-header-height, 50px))">
      {/* Шапка: Back + заголовок «от лица агента» + тех-пояснение */}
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
        <Title order={3}>{t(`meta.${moduleId}.title`)}</Title>
      </Group>
      <Title order={4}>{t(`meta.${moduleId}.tech`)}</Title>

      {error && (
        <Alert color="red" variant="light">
          {error}
        </Alert>
      )}

      {/* Выбор способа подключения + добавление */}
      <Group align="flex-end" gap="sm">
        <Select
          label={t('detail.providerType')}
          data={kindOptions}
          value={effectiveKind}
          onChange={(value) => value && setKind(value as ProviderKind)}
          allowDeselect={false}
          w={400}
        />
        <Button leftSection={<IconPlus size={16} />} onClick={openAdd}>
          {tCommon('add')}
        </Button>
      </Group>

      {/* Список добавленных провайдеров */}
      {loading && !config ? (
        <Group justify="center" py="xl">
          <Loader />
        </Group>
      ) : config && config.providers.length > 0 ? (
        <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
          {!config.selectedId && (
            <Text size="sm" c="dimmed">
              {t('detail.noActive')}
            </Text>
          )}

          <ScrollArea style={{ flex: 1, minHeight: 0 }}>
            <Stack gap="sm">
              {config.providers.map((provider) => (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  active={provider.id === config.selectedId}
                  deleting={deletingIds.includes(provider.id)}
                  onEdit={() => openEdit(provider)}
                  onUse={() => void selectProvider(moduleId, provider.id)}
                  onDelete={() => setDeleteTarget(provider)}
                />
              ))}
            </Stack>
          </ScrollArea>
        </Stack>
      ) : (
        <Text c="dimmed" py="md">
          {t('detail.empty')}
        </Text>
      )}

      {/* Модалка add/edit — форма kind добавляемого/редактируемого провайдера */}
      <Modal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={t(editing ? 'detail.editTitle' : 'detail.addTitle', {
          kind: PROVIDER_KIND_LABELS[editorKind],
        })}
        closeOnClickOutside={!saving}
        closeOnEscape={!saving}
      >
        <FormComponent
          key={editing?.id ?? 'new'}
          module={moduleId}
          saving={saving}
          initial={editing ?? undefined}
          modelSuggestions={suggestionsMap[`${moduleId}:${editorKind}`]}
          modelsLoading={suggestionsLoading.includes(`${moduleId}:${editorKind}`)}
          voiceSuggestions={moduleId === 'tts' ? voiceSuggestionsMap[editorKind] : undefined}
          voicesLoading={moduleId === 'tts' && voiceSuggestionsLoading.includes(editorKind)}
          onApiKeyInput={handleApiKeyInput}
          onCatalogHint={handleCatalogHint}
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

export { ModuleDetail };
