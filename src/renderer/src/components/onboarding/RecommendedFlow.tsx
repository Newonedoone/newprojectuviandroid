import { useEffect, useState } from 'react';
import {
  Alert,
  Anchor,
  Autocomplete,
  Button,
  Group,
  Loader,
  PasswordInput,
  SegmentedControl,
  Select,
  Stack,
  Stepper,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { PROVIDER_KIND_LABELS } from '@renderer/pages/Modules/meta';
import { useKindOptions } from '@renderer/pages/Modules/kind-options';
import { voiceAutocompleteData, voiceLabels } from '@renderer/pages/Modules/providers/shared';
import type { ModuleId } from '@renderer/pages/Modules/types';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import {
  RECOMMENDED_LLM_KINDS,
  RECOMMENDED_OPENROUTER_SETUP,
  RECOMMENDED_SETUP,
  applyRecommendedSetup,
  llmSetupName,
  modulesLosingActiveProvider,
  recommendedLlmOption,
  voiceSetupModels,
  voiceSetupName,
  type RecommendedLlmKind,
  type RecommendedVariant,
} from './recommended';

// В UI «Recommended» есть два способа подключения. С отдельными ключами
// пользователь настраивает ElevenLabs, выбирает голос и подключает LLM.
// С одним ключом OpenRouter все три модуля работают через него, отдельного
// шага LLM нет. Голос можно выбрать из пресетов или указать voice_id вручную.
// При прямом подключении ElevenLabs также доступна библиотека аккаунта.
//
// Ключи проверяет modules:validateKey. Прогресс хранится в useOnboardingStore
// и переживает закрытие окна мастера. Здесь храним состояние текущей проверки
// и ошибки формы. Записи мастера находит и обновляет applyRecommendedSetup.

const ELEVENLABS_KEYS_URL = 'https://elevenlabs.io/app/settings/api-keys';

// Число поддерживаемых способов подключения — для строки «сможете выбрать
// любого из N» на финише (живое, из каталога kind'ов — не протухает).
const PROVIDER_KIND_COUNT = Object.keys(PROVIDER_KIND_LABELS).length;

// Вид ошибки проверки ключа; текст — i18n-ключи rec.errors.* (перевод в рендере).
// restricted — рабочий, но ограниченный ключ ElevenLabs («Restrict Key»).
type KeyErrorReason = 'unauthorized' | 'unreachable' | 'restricted';

// Шаги степпера по ветке: в ветке одного ключа шага LLM нет (ключ тот же, модель
// подставляет мастер). Индекс recStep — позиция в этом списке.
type RecStepId = 'key' | 'voice' | 'llm' | 'finish';
const STEPS_BY_VARIANT: Record<RecommendedVariant, readonly RecStepId[]> = {
  separate: ['key', 'voice', 'llm', 'finish'],
  openrouter: ['key', 'voice', 'finish'],
};

// Вариант OpenRouter шага LLM — его модель и страница ключа для ветки одного ключа.
const OPENROUTER_OPTION = recommendedLlmOption('openrouter');

interface RecommendedFlowProps {
  /** Назад на welcome-экран. */
  onBack: () => void;
  onClose: () => void;
}

function RecommendedFlow({ onBack, onClose }: RecommendedFlowProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `onboarding` (rec.*); заголовки модулей —
  // из неймспейса `modules` (meta.<id>.title), имена моделей/брендов — данные.
  const { t } = useTranslation('onboarding');
  const { t: tCommon } = useTranslation('common');
  const { t: tModules } = useTranslation('modules');

  const variant = useOnboardingStore((s) => s.recVariant);
  const setVariant = useOnboardingStore((s) => s.setRecVariant);
  const oneKey = variant === 'openrouter';
  const steps = STEPS_BY_VARIANT[variant];
  const step = useOnboardingStore((s) => s.recStep);
  const setStep = useOnboardingStore((s) => s.setRecStep);
  // Ветку меняют только на первом шаге, так что индекс шага всегда в пределах списка.
  const stepId: RecStepId = steps[step] ?? 'key';

  // Названия шагов показываем в содержимом и aria-label индикатора.
  // На шаге ключа используем бренд, на шаге выбора LLM — название модуля.
  const stepTitles: Record<RecStepId, string> = {
    key: PROVIDER_KIND_LABELS[oneKey ? 'openrouter' : 'elevenlabs'],
    voice: t('rec.steps.voice'),
    llm: tModules('meta.llm.title'),
    finish: t('rec.steps.finish'),
  };

  const elKey = useOnboardingStore((s) => s.elevenLabsKey);
  const setElKey = useOnboardingStore((s) => s.setElevenLabsKey);
  // Ключ ветки одного ключа — тот же слот, что у варианта OpenRouter шага LLM.
  const openRouterKey = useOnboardingStore((s) => s.llmKeys.openrouter ?? '');
  const llmKind = useOnboardingStore((s) => s.llmKind);
  const setLlmKind = useOnboardingStore((s) => s.setLlmKind);
  const llmKey = useOnboardingStore((s) => (s.llmKind ? (s.llmKeys[s.llmKind] ?? '') : ''));
  const setLlmKey = useOnboardingStore((s) => s.setLlmKey);
  // null — вариант ещё не выбран (предвыбора нет): описание/ссылка/ключ не показываются.
  const llmOption = llmKind ? recommendedLlmOption(llmKind) : null;
  // Пометки о бесплатном доступе совпадают со списком LLM в UI «Modules».
  const llmKindOptions = useKindOptions('llm', RECOMMENDED_LLM_KINDS);
  const voice = useOnboardingStore((s) => s.voice);
  const setVoice = useOnboardingStore((s) => s.setVoice);
  // null — библиотека голосов не загружена (эффект шага Voice дозагрузит);
  // пустой список — загрузка не удалась (шаг деградирует в ручной ввод voice_id).
  const voiceOptions = useOnboardingStore((s) => s.voiceOptions);
  const completed = useOnboardingStore((s) => s.completed);

  const [validating, setValidating] = useState(false);
  // Ошибка проверки ключа — общий слот (видим только текущий шаг с ключом);
  // храним ВИД ошибки, перевод — в рендере (перерисуется при смене языка).
  const [keyError, setKeyError] = useState<KeyErrorReason | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  // Загрузка библиотеки голосов — единственная точка: эффект шага Voice.
  // Покрывает и штатный переход (Continue сбрасывает voiceOptions в null),
  // и резюме сессии (закрыл модалку во время загрузки → открыл на шаге Voice).
  // Предвыбора НЕТ: выбор всегда за пользователем
  // (Continue заблокирован, пока голос не выбран); уже выбранный голос сохраняем,
  // только если он ещё есть в списках (ключ могли сменить на другой аккаунт).
  // Ветка OpenRouter: без ключа ElevenLabs труба отдаёт только кураторские пресеты;
  // список не исчерпывающий (поле принимает любой voice_id) — голос не сбрасываем.
  useEffect(() => {
    if (stepId !== 'voice' || voiceOptions !== null) return;
    if (!oneKey && elKey.trim() === '') return;
    const key = oneKey ? undefined : elKey.trim();
    void (async () => {
      const suggestions = await window.electronModules.listVoices('elevenlabs', key);
      const store = useOnboardingStore.getState();
      store.setVoiceOptions(suggestions);
      if (oneKey) return;
      const current = store.voice;
      const alive = [...suggestions.suggested, ...suggestions.all].some((v) => v.value === current);
      if (current !== '' && !alive) store.setVoice('');
    })();
  }, [stepId, voiceOptions, elKey, oneKey]);

  // Шаг ключа (ElevenLabs или OpenRouter — по ветке): валидация; сброс библиотеки
  // голосов на переходе — ключ мог смениться, эффект выше перечитает список под него.
  const continueFromKey = async (): Promise<void> => {
    setValidating(true);
    setKeyError(null);
    try {
      const verdict = oneKey
        ? await window.electronModules.validateKey('openrouter', openRouterKey.trim())
        : await window.electronModules.validateKey('elevenlabs', elKey.trim());
      if (!verdict.ok) {
        setKeyError(verdict.reason ?? 'unreachable');
        return;
      }
      useOnboardingStore.getState().setVoiceOptions(null);
      setStep(1);
    } finally {
      setValidating(false);
    }
  };

  const continueFromLlm = async (): Promise<void> => {
    if (!llmKind) return;
    setValidating(true);
    setKeyError(null);
    try {
      const verdict = await window.electronModules.validateKey(llmKind, llmKey.trim());
      if (!verdict.ok) {
        setKeyError(verdict.reason ?? 'unreachable');
        return;
      }
      setStep(steps.indexOf('finish'));
    } finally {
      setValidating(false);
    }
  };

  const apply = async (): Promise<void> => {
    // Ветка одного ключа: LLM — вариант OpenRouter с тем же ключом.
    const kind: RecommendedLlmKind | null = oneKey ? 'openrouter' : llmKind;
    if (!kind) return; // недостижимо: шаг LLM без выбора не пропускает
    setApplying(true);
    setApplyError(null);
    try {
      await applyRecommendedSetup({
        variant,
        elevenLabsKey: elKey.trim(),
        voice: voice.trim(),
        llmKind: kind,
        llmKey: (oneKey ? openRouterKey : llmKey).trim(),
      });
      // Экран успеха; закрытие модалки сбросит прогресс мастера (closeWizard).
      useOnboardingStore.getState().markCompleted();
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  // Успех: сетап применён — приглашаем поздороваться (дальше знакомство ведёт
  // скилл first-meeting, если включён).
  if (completed) {
    return (
      <Stack align="center" gap="sm" py="md">
        {/* Крупная галочка без круглой подложки; цвет — тот же, что был
            у иконки в подложке light-варианта. */}
        <IconCircleCheck size={56} stroke={1.5} color="var(--mantine-color-green-light-color)" />
        <Text fw={600}>{t('rec.success.title')}</Text>
        <Text size="sm" c="dimmed" ta="center" maw={380}>
          {t('rec.success.body')}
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

  // Модули, чей активный провайдер будет переключён на setup-запись (честное
  // предупреждение на финальном шаге; записи пользователя остаются в списках).
  const switching = stepId === 'finish' ? modulesLosingActiveProvider() : [];

  const backFromStep = (): void => {
    setKeyError(null);
    if (step === 0) onBack();
    else setStep(step - 1);
  };

  const continueAction: Record<RecStepId, { run: () => void; disabled: boolean }> = {
    key: {
      run: () => void continueFromKey(),
      disabled: (oneKey ? openRouterKey : elKey).trim() === '',
    },
    voice: { run: () => setStep(step + 1), disabled: voice.trim() === '' },
    llm: { run: () => void continueFromLlm(), disabled: llmKind === null || llmKey.trim() === '' },
    finish: { run: () => void apply(), disabled: false },
  };

  // Смена ветки (только на первом шаге): ошибка проверки относилась к ключу другой ветки.
  const changeVariant = (next: RecommendedVariant): void => {
    setKeyError(null);
    setVariant(next);
  };

  // Модели STT/TTS ветки и LLM для сводки финала: в ветке одного ключа — вариант OpenRouter.
  const voiceModels = voiceSetupModels(variant);
  const summaryLlm = oneKey ? OPENROUTER_OPTION : llmOption;

  // Как в UI «Modules», показываем сначала предложенные голоса, затем
  // остальные голоса аккаунта. Повторяющиеся ID исключает main.
  const voiceGroups =
    voiceOptions === null
      ? []
      : [
          { group: tModules('form.suggested'), items: voiceOptions.suggested },
          { group: tModules('form.allVoices'), items: voiceOptions.all },
        ]
          .filter((g) => g.items.length > 0)
          .map((g) => ({
            group: g.group,
            items: g.items.map((v) => ({ value: v.value, label: v.label ?? v.value })),
          }));

  // Подсказки ветки одного ключа — тот же Autocomplete, что поле Voice формы Modules:
  // в значении voice_id, имена рисует renderOption.
  const voiceNames = voiceLabels(voiceOptions ?? undefined);

  // Заголовок шага в контенте — замена подписей у кружков степпера («N of N»
  // не дублируем: прогресс и так виден по кружкам).
  const stepOverline = (id: RecStepId): React.JSX.Element => (
    <Title order={4}>{stepTitles[id]}</Title>
  );

  const summaryRow = (module: ModuleId, name: string, model: string): React.JSX.Element => (
    <Group justify="space-between" key={module}>
      <Text size="sm" c="dimmed">
        {tModules(`meta.${module}.title`)}
      </Text>
      <Text size="sm">
        {name} · {model}
      </Text>
    </Group>
  );

  // Смена варианта LLM: ключ каждого варианта хранится отдельно (стор), ошибку
  // проверки прежнего ключа сбрасываем — она относилась к другому провайдеру.
  const changeLlmKind = (kind: RecommendedLlmKind): void => {
    setKeyError(null);
    setLlmKind(kind);
  };

  return (
    <Stack gap="md">
      {/* Кружки без подписей — интервалы равные по построению; имя шага — в оверлайне контента.
          Шаг LLM есть только в ветке отдельных ключей (Stepper пропускает false-детей). */}
      <Stepper active={step} size="xs" allowNextStepsSelect={false}>
        <Stepper.Step aria-label={stepTitles.key}>
          <Stack gap="sm" mt="md">
            {stepOverline('key')}
            {/* Ветка пути: по умолчанию — отдельные ключи (прежний флоу). */}
            <SegmentedControl<RecommendedVariant>
              fullWidth
              data={[
                { value: 'separate', label: t('rec.variant.separate') },
                { value: 'openrouter', label: t('rec.variant.openrouter') },
              ]}
              value={variant}
              onChange={changeVariant}
              disabled={validating}
            />
            {oneKey ? (
              <>
                <Text size="sm">
                  {t('rec.or.intro', {
                    sttModel: RECOMMENDED_OPENROUTER_SETUP.stt.modelName,
                    llmModel: OPENROUTER_OPTION.modelName,
                    ttsModel: RECOMMENDED_OPENROUTER_SETUP.tts.modelName,
                  })}
                </Text>
                <Text size="sm" c="dimmed">
                  {t('rec.el.noAccount')}{' '}
                  <Anchor href={OPENROUTER_OPTION.keyUrl} target="_blank" rel="noreferrer">
                    {t('rec.llm.createKey', { site: OPENROUTER_OPTION.site })}
                  </Anchor>
                </Text>
                <PasswordInput
                  label={t('rec.llm.keyLabel', { provider: PROVIDER_KIND_LABELS.openrouter })}
                  required
                  value={openRouterKey}
                  onChange={(e) => {
                    setLlmKey('openrouter', e.currentTarget.value);
                    setKeyError(null);
                  }}
                  error={keyError ? t(`rec.errors.${keyError}`) : null}
                  disabled={validating}
                  data-autofocus
                />
              </>
            ) : (
              <>
                <Text size="sm">
                  {t('rec.el.intro', {
                    sttModel: RECOMMENDED_SETUP.stt.model,
                    ttsModel: RECOMMENDED_SETUP.tts.model,
                  })}
                </Text>
                <Text size="sm" c="dimmed">
                  {t('rec.el.noAccount')}{' '}
                  <Anchor href={ELEVENLABS_KEYS_URL} target="_blank" rel="noreferrer">
                    {t('rec.el.createKey')}
                  </Anchor>
                </Text>
                {/* Ловушка кабинета ElevenLabs: «Restrict Key» при создании
                    ключа включён по умолчанию, и все функции у ключа — «No Access».
                    Подсказка — рядом со ссылкой, куда пользователь смотрит перед
                    переходом в кабинет; ошибка проверки ловит пропустивших. */}
                <Text size="sm" c="dimmed">
                  {t('rec.el.restrictHint')}
                </Text>
                <PasswordInput
                  label={t('rec.el.keyLabel')}
                  required
                  value={elKey}
                  onChange={(e) => {
                    setElKey(e.currentTarget.value);
                    setKeyError(null);
                  }}
                  error={keyError ? t(`rec.errors.${keyError}`) : null}
                  disabled={validating}
                  data-autofocus
                />
              </>
            )}
          </Stack>
        </Stepper.Step>
        <Stepper.Step aria-label={stepTitles.voice}>
          <Stack gap="sm" mt="md">
            {stepOverline('voice')}
            {oneKey ? (
              <>
                <Text size="sm">{t('rec.voice.introOpenRouter')}</Text>
                {/* Как поле Voice формы Modules: Suggested — кураторские премейды
                    ElevenLabs, свой voice_id вводится вручную. */}
                <Autocomplete
                  label={t('rec.voice.voiceLabel')}
                  placeholder={t('rec.voice.voicePlaceholder')}
                  required
                  value={voice}
                  onChange={setVoice}
                  data={voiceAutocompleteData(voiceOptions ?? undefined)}
                  renderOption={({ option }) =>
                    voiceNames[option.value] ? (
                      <Group gap={8} wrap="nowrap" justify="space-between" flex={1}>
                        <Text size="sm">{voiceNames[option.value]}</Text>
                        <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                          {option.value}
                        </Text>
                      </Group>
                    ) : (
                      option.value
                    )
                  }
                  clearable
                  maxDropdownHeight={240}
                />
              </>
            ) : (
              <>
                <Text size="sm">{t('rec.voice.intro')}</Text>
                {voiceOptions === null ? (
                  <Group gap="xs">
                    <Loader size="xs" />
                    <Text size="sm" c="dimmed">
                      {t('rec.voice.loading')}
                    </Text>
                  </Group>
                ) : voiceGroups.length > 0 ? (
                  <Select
                    label={t('rec.voice.voiceLabel')}
                    placeholder={t('rec.voice.voicePlaceholder')}
                    searchable
                    allowDeselect={false}
                    value={voice === '' ? null : voice}
                    onChange={(v) => setVoice(v ?? '')}
                    data={voiceGroups}
                    maxDropdownHeight={240}
                  />
                ) : (
                  <TextInput
                    label={t('rec.voice.voiceIdLabel')}
                    description={t('rec.voice.voiceIdHint')}
                    value={voice}
                    onChange={(e) => setVoice(e.currentTarget.value)}
                  />
                )}
              </>
            )}
          </Stack>
        </Stepper.Step>
        {!oneKey && (
          <Stepper.Step aria-label={stepTitles.llm}>
            <Stack gap="sm" mt="md">
              {stepOverline('llm')}
              <Text size="sm">{t('rec.llm.intro')}</Text>
              {/* Провайдер на выбор, модель подставляет мастер
                  (RECOMMENDED_LLM_OPTIONS). Предвыбора нет: пользователь сам открывает
                  селект и видит пометки free tier; описание варианта, ссылка на ключ
                  и поле ключа появляются после выбора. */}
              <Select
                label={tModules('detail.providerType')}
                placeholder={t('rec.llm.providerPlaceholder')}
                data={llmKindOptions}
                value={llmKind}
                onChange={(value) => value && changeLlmKind(value as RecommendedLlmKind)}
                allowDeselect={false}
                disabled={validating}
              />
              {llmKind && llmOption && (
                <>
                  <Text size="sm" c="dimmed">
                    {t(`rec.llm.why.${llmKind}`, { model: llmOption.modelName })}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {t('rec.el.noAccount')}{' '}
                    <Anchor href={llmOption.keyUrl} target="_blank" rel="noreferrer">
                      {t('rec.llm.createKey', { site: llmOption.site })}
                    </Anchor>
                  </Text>
                  <PasswordInput
                    label={t('rec.llm.keyLabel', { provider: PROVIDER_KIND_LABELS[llmKind] })}
                    required
                    value={llmKey}
                    onChange={(e) => {
                      setLlmKey(llmKind, e.currentTarget.value);
                      setKeyError(null);
                    }}
                    error={keyError ? t(`rec.errors.${keyError}`) : null}
                    disabled={validating}
                  />
                </>
              )}
            </Stack>
          </Stepper.Step>
        )}
        <Stepper.Step aria-label={stepTitles.finish}>
          <Stack gap="sm" mt="md">
            {stepOverline('finish')}
            <Text size="sm">{t('rec.finish.intro')}</Text>
            <Stack gap={4}>
              {summaryRow('stt', voiceSetupName(variant), voiceModels.stt)}
              {summaryLlm && summaryRow('llm', llmSetupName(summaryLlm.kind), summaryLlm.model)}
              {summaryRow('tts', voiceSetupName(variant), voiceModels.tts)}
            </Stack>
            {/* Серый, не жёлтый: предупреждение
                информационное, «жёлтая тревога» на финише перебарщивала. */}
            {switching.length > 0 && (
              <Alert color="gray" variant="light">
                {t('rec.finish.switchWarning', {
                  modules: switching.map((m) => tModules(`meta.${m}.title`)).join(', '),
                })}
              </Alert>
            )}
            {applyError && (
              <Alert color="red" variant="light">
                {applyError}
              </Alert>
            )}
            <Text size="sm" c="dimmed">
              {t('rec.finish.outro', { count: PROVIDER_KIND_COUNT })}
            </Text>
          </Stack>
        </Stepper.Step>
      </Stepper>
      <Group justify="space-between">
        <Button
          variant="subtle"
          color="gray"
          onClick={backFromStep}
          disabled={validating || applying}
        >
          {t('rec.back')}
        </Button>
        <Button
          onClick={continueAction[stepId].run}
          loading={stepId === 'finish' ? applying : validating}
          disabled={continueAction[stepId].disabled}
        >
          {stepId === 'finish' ? t('rec.finish.apply') : t('rec.continue')}
        </Button>
      </Group>
    </Stack>
  );
}

export { RecommendedFlow };
