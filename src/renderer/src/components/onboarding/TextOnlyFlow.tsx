import { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Button,
  Group,
  PasswordInput,
  SegmentedControl,
  Select,
  Stack,
  Stepper,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import {
  API_KEY_MIN_LENGTH,
  KINDS_BY_MODULE,
  PROVIDER_KIND_LABELS,
  catalogNeedsApiKey,
  hasModelCatalog,
} from '@renderer/pages/Modules/meta';
import { useKindOptions } from '@renderer/pages/Modules/kind-options';
import { ModuleExtraFields } from '@renderer/pages/Modules/providers/ModuleExtraFields';
import {
  buildModuleExtras,
  modelAutocompleteData,
  type ExtraValues,
} from '@renderer/pages/Modules/providers/shared';
import type { ProviderDraft, ProviderKind } from '@renderer/pages/Modules/types';
import { useModulesStore } from '@renderer/store/useModulesStore';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import { useSubtitlesStore } from '@renderer/store/useSubtitlesStore';
import { TEXT_ONLY_SETUP_NAME, applyTextOnlySetup, llmLosingActiveProvider } from './text-only';

// Три шага текстовой настройки — подключение, модель и завершение.
// Используем тот же список KINDS_BY_MODULE.llm, что и в Modules,
// подписи PROVIDER_KIND_LABELS, чекбоксы capability — общий ModuleExtraFields,
// автокомплит модели — та же труба подсказок. Auth-поля по kind задаёт таблица
// AUTH_FIELDS (у большинства kind'ов — только ключ). Живой проверки ключа нет
// (неверный ключ покажет per-use модалка первого хода).
// Применение — applyTextOnlySetup (setup-запись по маркеру «LLM (Setup)»).
// Прогресс (шаг/поля) — в useOnboardingStore, переживает закрытие модалки.

interface TextOnlyFlowProps {
  /** Назад на welcome-экран. */
  onBack: () => void;
  onClose: () => void;
}

// Поля авторизации по kind (зеркало форм Modules): у большинства — только ключ;
// baseURL — generic/локальные серверы; plan — OpenCode (Go/Zen). local — ключ
// опционален, ollama-lmstudio — ключа нет вовсе.
interface AuthFields {
  apiKey: 'required' | 'optional' | 'none';
  baseURL: boolean;
  plan: boolean;
}

const DEFAULT_AUTH: AuthFields = { apiKey: 'required', baseURL: false, plan: false };
const AUTH_OVERRIDES: Partial<Record<ProviderKind, AuthFields>> = {
  'openai-compatible': { apiKey: 'required', baseURL: true, plan: false },
  local: { apiKey: 'optional', baseURL: true, plan: false },
  'ollama-lmstudio': { apiKey: 'none', baseURL: true, plan: false },
  opencode: { apiKey: 'required', baseURL: false, plan: true },
};

function authFieldsOf(kind: ProviderKind): AuthFields {
  return AUTH_OVERRIDES[kind] ?? DEFAULT_AUTH;
}

function TextOnlyFlow({ onBack, onClose }: TextOnlyFlowProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `onboarding` (to.* + переиспользование rec.finish/
  // rec.success); подписи полей — из неймспейса `modules` (form.*), как у форм
  // раздела; подписи kind'ов — бренды (не переводятся).
  const { t } = useTranslation('onboarding');
  const { t: tCommon } = useTranslation('common');
  const { t: tModules } = useTranslation('modules');
  const { t: tSettings } = useTranslation('settings');

  const step = useOnboardingStore((s) => s.textStep);
  const setStep = useOnboardingStore((s) => s.setTextStep);
  const progress = useOnboardingStore((s) => s.textOnly);
  const patch = useOnboardingStore((s) => s.patchTextOnly);
  const completed = useOnboardingStore((s) => s.completed);

  const suggestionsMap = useModulesStore((s) => s.modelSuggestions);
  const suggestionsLoading = useModulesStore((s) => s.modelSuggestionsLoading);
  const loadModelSuggestions = useModulesStore((s) => s.loadModelSuggestions);

  // Показываем те же варианты и пометки о бесплатном доступе, что и в UI «Modules».
  const kindOptions = useKindOptions('llm', KINDS_BY_MODULE.llm);
  // До выбора способа подключения скрываем поля авторизации.
  const auth = progress.kind ? authFieldsOf(progress.kind) : null;

  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  // Подсказки моделей на шаге Модель: публичные каталоги — сразу, key-gated — с
  // ключом шага 1 (он уже введён к этому моменту); kind-зависимый extra —
  // план OpenCode / baseURL локального сервера.
  useEffect(() => {
    const kind = progress.kind;
    if (step !== 1 || !kind || !hasModelCatalog(kind)) return;
    const key = progress.apiKey.trim();
    const extra =
      kind === 'opencode'
        ? progress.plan
        : kind === 'ollama-lmstudio'
          ? progress.baseURL.trim()
          : undefined;
    void loadModelSuggestions(
      'llm',
      kind,
      catalogNeedsApiKey(kind) && key.length >= API_KEY_MIN_LENGTH ? key : undefined,
      extra,
    );
    // Ровно на входе в шаг (и при смене kind в фоне не бывает — kind меняется на шаге 0).
  }, [step, progress.kind, progress.apiKey, progress.plan, progress.baseURL, loadModelSuggestions]);

  // Смена способа подключения обнуляет модель (каталоги разные) — ключ оставляем
  // (мог быть общий у смежных кабинетов, а лишний сотрётся сам при вводе).
  const changeKind = (kind: ProviderKind): void => {
    if (kind === progress.kind) return;
    patch({ kind, model: '' });
  };

  // Черновик провайдера из прогресса (валидацию держит main/normalizeProvider).
  // Каст через unknown — юнион ProviderDraft собирается по таблице AUTH_FIELDS.
  const buildDraft = (kind: ProviderKind, fields: AuthFields): ProviderDraft => {
    const extras: ExtraValues = {
      language: '',
      voice: '',
      format: 'pcm',
      supportsTools: progress.supportsTools,
      supportsVision: progress.supportsVision,
    };
    return {
      kind,
      name: TEXT_ONLY_SETUP_NAME,
      model: progress.model.trim(),
      ...(fields.apiKey === 'required' || (fields.apiKey === 'optional' && progress.apiKey.trim())
        ? { apiKey: progress.apiKey.trim() }
        : {}),
      ...(fields.baseURL ? { baseURL: progress.baseURL.trim() } : {}),
      ...(fields.plan ? { plan: progress.plan } : {}),
      ...buildModuleExtras('llm', extras),
    } as unknown as ProviderDraft;
  };

  const apply = async (): Promise<void> => {
    if (!progress.kind || !auth) return; // недостижимо: шаг 0 без выбора не пропускает
    setApplying(true);
    setApplyError(null);
    try {
      await applyTextOnlySetup(buildDraft(progress.kind, auth));
      // Субтитры — по свитчу финиша: глобальный дефолт ВЫКЛ,
      // включаются они именно при настройке текстового режима. Пишем явное
      // решение пользователя в обе стороны (снятый свитч тоже применяется);
      // до Apply настройка не трогается — прерванный мастер следов не оставляет.
      useSubtitlesStore.getState().setSettings({ enabled: progress.subtitles });
      // Экран успеха; закрытие модалки сбросит прогресс мастера (closeWizard).
      useOnboardingStore.getState().markCompleted();
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  if (completed) {
    return (
      <Stack align="center" gap="sm" py="md">
        {/* Крупная галочка без подложки — как на экране успеха Recommended-пути. */}
        <IconCircleCheck size={56} stroke={1.5} color="var(--mantine-color-green-light-color)" />
        <Text fw={600}>{t('rec.success.title')}</Text>
        <Text size="sm" c="dimmed" ta="center" maw={380}>
          {t('to.success.body')}
        </Text>
        <Group mt="xs">
          <Button variant="default" onClick={onClose}>
            {tCommon('close')}
          </Button>
          <Button
            onClick={() => {
              // Навигация случится ПОСЛЕ exit-анимации модалки (onExitTransitionEnd
              // в OnboardingModal) — иначе маунт Home фризит её fade-out.
              useOnboardingStore.getState().requestGoHome();
              onClose();
            }}
          >
            {t('rec.success.sayHi')}
          </Button>
        </Group>
      </Stack>
    );
  }

  const stepTitles = ['LLM', tModules('form.model'), t('rec.steps.finish')];
  // Подпись провайдера для сводки финиша (на финише kind всегда выбран).
  const kindLabel = progress.kind ? PROVIDER_KIND_LABELS[progress.kind] : '';
  const switching = step === 2 && llmLosingActiveProvider();

  const stepValid: Record<number, boolean> = {
    0:
      auth !== null &&
      (auth.apiKey !== 'required' || progress.apiKey.trim() !== '') &&
      (!auth.baseURL || progress.baseURL.trim() !== ''),
    1: progress.model.trim() !== '',
    2: true,
  };

  const back = (): void => {
    if (step === 0) onBack();
    else setStep(step - 1);
  };

  return (
    <Stack gap="md">
      {/* Кружки без подписей — как в Recommended; имя шага — оверлайном в контенте. */}
      <Stepper active={step} size="xs" allowNextStepsSelect={false}>
        <Stepper.Step aria-label={stepTitles[0]}>
          <Stack gap="sm" mt="md">
            <Title order={4}>{stepTitles[0]}</Title>
            <Text size="sm">{t('to.intro')}</Text>
            {/* Пользователь открывает список и видит доступные варианты до выбора. */}
            <Select
              label={tModules('detail.providerType')}
              placeholder={t('rec.llm.providerPlaceholder')}
              data={kindOptions}
              value={progress.kind}
              onChange={(value) => value && changeKind(value as ProviderKind)}
              allowDeselect={false}
              searchable
            />
            {auth?.plan && (
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  {tModules('form.plan')}
                </Text>
                <SegmentedControl
                  fullWidth
                  data={[
                    { value: 'go', label: 'Go' },
                    { value: 'zen', label: 'Zen' },
                  ]}
                  value={progress.plan}
                  onChange={(value) => patch({ plan: value as 'go' | 'zen' })}
                />
              </Stack>
            )}
            {auth?.baseURL && (
              <TextInput
                label={tModules('form.baseUrl')}
                required
                value={progress.baseURL}
                onChange={(e) => patch({ baseURL: e.currentTarget.value })}
                data-autofocus={auth.apiKey === 'none'}
              />
            )}
            {auth && auth.apiKey !== 'none' && (
              <PasswordInput
                label={tModules('form.apiKey')}
                required={auth.apiKey === 'required'}
                value={progress.apiKey}
                onChange={(e) => patch({ apiKey: e.currentTarget.value })}
                data-autofocus={!auth.baseURL}
              />
            )}
          </Stack>
        </Stepper.Step>
        <Stepper.Step aria-label={stepTitles[1]}>
          <Stack gap="sm" mt="md">
            <Title order={4}>{stepTitles[1]}</Title>
            <Text size="sm">{t('to.modelIntro')}</Text>
            <Autocomplete
              label={tModules('form.model')}
              required
              value={progress.model}
              onChange={(model) => patch({ model })}
              data={modelAutocompleteData(suggestionsMap[`llm:${progress.kind}`])}
              clearable
              maxDropdownHeight={280}
              loading={suggestionsLoading.includes(`llm:${progress.kind}`)}
              data-autofocus
            />
            <ModuleExtraFields
              module="llm"
              values={{
                language: '',
                voice: '',
                format: 'pcm',
                supportsTools: progress.supportsTools,
                supportsVision: progress.supportsVision,
              }}
              onChange={(values) =>
                patch({
                  supportsTools: values.supportsTools,
                  supportsVision: values.supportsVision,
                })
              }
              disabled={false}
            />
          </Stack>
        </Stepper.Step>
        <Stepper.Step aria-label={stepTitles[2]}>
          <Stack gap="sm" mt="md">
            <Title order={4}>{stepTitles[2]}</Title>
            <Text size="sm">{t('rec.finish.intro')}</Text>
            <Group justify="space-between">
              <Text size="sm" c="dimmed">
                {tModules('meta.llm.title')}
              </Text>
              <Text size="sm">
                {TEXT_ONLY_SETUP_NAME} · {kindLabel} · {progress.model.trim()}
              </Text>
            </Group>
            {/* Субтитры: предвыбран ВКЛ — глобальный дефолт
                ВЫКЛ, включение происходит именно здесь, при настройке текстового
                режима. Подпись — та же, что у свитчера в Settings → Appearance
                (одна настройка — один текст); применяется по Apply. */}
            <Switch
              label={tSettings('appearance.subtitles.enable.label')}
              description={t('to.subtitlesHint')}
              checked={progress.subtitles}
              onChange={(e) => patch({ subtitles: e.currentTarget.checked })}
              disabled={applying}
            />
            {switching && (
              <Alert color="gray" variant="light">
                {t('rec.finish.switchWarning', { modules: tModules('meta.llm.title') })}
              </Alert>
            )}
            {applyError && (
              <Alert color="red" variant="light">
                {applyError}
              </Alert>
            )}
          </Stack>
        </Stepper.Step>
      </Stepper>
      {/* Футер шагов: Back слева (subtle), Continue/Apply справа — как в Recommended. */}
      <Group justify="space-between">
        <Button variant="subtle" color="gray" onClick={back} disabled={applying}>
          {t('rec.back')}
        </Button>
        <Button
          onClick={step === 2 ? () => void apply() : () => setStep(step + 1)}
          loading={applying}
          disabled={!stepValid[step]}
        >
          {step === 2 ? t('rec.finish.apply') : t('rec.continue')}
        </Button>
      </Group>
    </Stack>
  );
}

export { TextOnlyFlow };
