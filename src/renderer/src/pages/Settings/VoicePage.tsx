import {
  Stack,
  Title,
  Divider,
  Switch,
  SegmentedControl,
  Text,
  Table,
  ActionIcon,
  Tooltip,
  ScrollArea,
  TextInput,
} from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';

// Таб Voice раздела Settings: Voice interruption (barge-in), Wake word
// и Speaker recognition. Контент перенесён 1:1 из прежней монолитной SettingsPage;
// шелл с табами — pages/Settings/index.tsx. Тексты — в i18n-неймспейсе `settings`
// (ветки voice.*), общие — `common`.

// Снимок состояния распознавания говорящих (тип выводим из preload-API, как у Scheduler).
type SpeakersState = Awaited<ReturnType<typeof window.electronSpeakers.getState>>;

// Настройки wake word (тип выводим из preload-API, как SpeakersState).
type WakeWordState = Awaited<ReturnType<typeof window.electronSettings.getWakeWord>>;

function SettingsVoicePage(): React.JSX.Element {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');

  const bargeInEnabled = useAssistantStore((s) => s.bargeInEnabled);
  const bargeInSensitivity = useAssistantStore((s) => s.bargeInSensitivity);
  const setBargeInEnabled = useAssistantStore((s) => s.setBargeInEnabled);
  const setBargeInSensitivity = useAssistantStore((s) => s.setBargeInSensitivity);

  const refreshContext = useAssistantStore((s) => s.refreshContext);
  const notifyWakeWordEnabled = useAssistantStore((s) => s.notifyWakeWordEnabled);

  // Распознавание говорящих: страничное состояние — рантайму renderer
  // значение не нужно (гейт целиком в main), тянуть через useAssistantStore незачем.
  const [speakers, setSpeakers] = useState<SpeakersState | null>(null);

  // Wake word: страничное состояние по той же причине (гейт по имени
  // целиком в main). Исключение — тогл enabled: о нём уведомляем AgentClient
  // (notifyWakeWordEnabled), чтобы в ALWAYS глушить микрореакцию
  // «слушаю». wakeWordName — черновик инпута; сохранение по blur/Enter,
  // сохранённое значение — в wakeWord.name. Включение без имени показывает
  // ошибку и фокусирует поле. Храним флаг ошибки, переводим при рендере.
  const [wakeWord, setWakeWord] = useState<WakeWordState | null>(null);
  const [wakeWordName, setWakeWordName] = useState('');
  const [wakeWordNameError, setWakeWordNameError] = useState(false);
  const wakeWordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.electronSpeakers.getState().then(setSpeakers);
    void window.electronSettings.getWakeWord().then((w) => {
      setWakeWord(w);
      setWakeWordName(w.name);
    });
  }, []);

  const wakeWordNameFilled = wakeWordName.split(',').some((variant) => variant.trim());

  const handleWakeWordToggle = async (enabled: boolean): Promise<void> => {
    if (!wakeWord) return;
    // Включение без единого обращения невозможно (инвариант «включено ⇒ непусто»):
    // вместо мёртвого disabled-свитча — объясняем интерактивно, чего не хватает.
    if (enabled && !wakeWordNameFilled) {
      setWakeWordNameError(true);
      wakeWordInputRef.current?.focus();
      return; // свитч контролируемый — визуально остаётся выключенным
    }
    // Имя шлём тем же патчем в обе стороны: при включении пользователь мог набрать
    // его и сразу щёлкнуть тогл (blur-сохранение ещё в полёте), при выключении —
    // персистим текущий черновик (в т.ч. пустой: с выключенным гейтом это легально).
    const next = await window.electronSettings.setWakeWord({ enabled, name: wakeWordName.trim() });
    setWakeWord(next);
    setWakeWordName(next.name);
    setWakeWordNameError(false);
    // Кэш тогла в AgentClient — синхронизируем сохранённым значением (main мог
    // отклонить включение с пустым именем).
    notifyWakeWordEnabled(next.enabled);
  };

  const handleWakeWordNameBlur = async (): Promise<void> => {
    if (!wakeWord) return;
    const name = wakeWordName.trim();
    if (!name.split(',').some((variant) => variant.trim())) {
      // Черновик пуст (или одни запятые). При включённом гейте пустое имя хранить
      // нельзя — честная inline-ошибка БЕЗ тихого отката и без сохранения (пользователь
      // сам решит: дописать имя или выключить свитч — выключение персистит пустое).
      if (wakeWord.enabled) {
        setWakeWordNameError(true);
        return;
      }
      // Если фильтр выключен, сохраняем и пустое имя, чтобы его можно было удалить.
      setWakeWordNameError(false);
      if (wakeWord.name === '') return;
      const cleared = await window.electronSettings.setWakeWord({ name });
      setWakeWord(cleared);
      setWakeWordName(cleared.name);
      return;
    }
    setWakeWordNameError(false);
    if (name === wakeWord.name) return;
    // main нормализует список (trim вариантов, выброс пустых) и вернёт итоговую форму.
    const next = await window.electronSettings.setWakeWord({ name });
    setWakeWord(next);
    setWakeWordName(next.name);
  };

  const handleSpeakersToggle = async (enabled: boolean): Promise<void> => {
    setSpeakers(await window.electronSpeakers.setEnabled(enabled));
    // Промпт-сегменты про метки говорящих зависят от тогла — пересобираем контекст
    // агента (как после Save на Character-странице).
    await refreshContext();
  };

  const handleSpeakerDelete = async (id: string): Promise<void> => {
    setSpeakers(await window.electronSpeakers.delete(id));
  };

  return (
    // Высота = вьюпорт минус хедер (50px) и шапка раздела (заголовок + табы шелла).
    // isolation:isolate — замкнуть стэкинг-контекст контента, чтобы z-index детей
    // (индикатор SegmentedControl) не перекрывал плавающую полосу прокрутки
    // ScrollArea (прецедент — ConnectorCard/SkillCard).
    <ScrollArea h="calc(100dvh - 187px)">
      <Stack gap="md" style={{ isolation: 'isolate' }}>
        <Title order={4}>{t('voice.voiceTitle')}</Title>
        <Divider my="0" />
        <Switch
          checked={bargeInEnabled}
          onChange={(e) => setBargeInEnabled(e.currentTarget.checked)}
          label={t('voice.bargeIn.label')}
          description={t('voice.bargeIn.description')}
        />
        <Stack gap="xs" style={{ opacity: bargeInEnabled ? 1 : 0.5 }}>
          <Text size="sm" fw={500}>
            {t('voice.bargeIn.sensitivityLabel')}
          </Text>
          <SegmentedControl
            value={bargeInSensitivity}
            onChange={(v) => setBargeInSensitivity(v as typeof bargeInSensitivity)}
            disabled={!bargeInEnabled}
            data={[
              { label: t('voice.bargeIn.low'), value: 'low' },
              { label: t('voice.bargeIn.medium'), value: 'medium' },
              { label: t('voice.bargeIn.high'), value: 'high' },
            ]}
          />
          <Text size="xs" c="dimmed">
            {t('voice.bargeIn.sensitivityHint')}
          </Text>
        </Stack>

        <Switch
          checked={wakeWord?.enabled ?? false}
          disabled={!wakeWord}
          onChange={(e) => void handleWakeWordToggle(e.currentTarget.checked)}
          label={t('voice.wakeWord.label')}
          description={t('voice.wakeWord.description')}
        />
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t('voice.wakeWord.namesLabel')}
          </Text>
          <TextInput
            ref={wakeWordInputRef}
            maw={320}
            placeholder={t('voice.wakeWord.namesPlaceholder')}
            value={wakeWordName}
            disabled={!wakeWord}
            error={wakeWordNameError ? t('voice.wakeWord.nameRequired') : undefined}
            onChange={(e) => {
              setWakeWordName(e.currentTarget.value);
              if (wakeWordNameError) setWakeWordNameError(false);
            }}
            onBlur={() => void handleWakeWordNameBlur()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <Text size="xs" c="dimmed">
            {t('voice.wakeWord.namesHint')}
          </Text>
        </Stack>

        <Title order={4} mt="md">
          {t('voice.speakers.title')}
        </Title>
        <Divider my="0" />
        <Switch
          checked={speakers?.enabled ?? false}
          disabled={!speakers || !speakers.modelAvailable}
          onChange={(e) => void handleSpeakersToggle(e.currentTarget.checked)}
          label={t('voice.speakers.label')}
          description={t('voice.speakers.description')}
        />
        {speakers && !speakers.modelAvailable && (
          <Text size="xs" c="red">
            {t('voice.speakers.modelMissing')}
          </Text>
        )}
        <Stack gap="xs" style={{ opacity: speakers?.enabled ? 1 : 0.5 }}>
          <Text size="sm" fw={500}>
            {t('voice.speakers.savedTitle')}
          </Text>
          {!speakers || speakers.speakers.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('voice.speakers.savedEmpty')}
            </Text>
          ) : (
            <Table withTableBorder withColumnBorders verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('voice.speakers.nameColumn')}</Table.Th>
                  <Table.Th w={110}>{t('voice.speakers.samplesColumn')}</Table.Th>
                  <Table.Th w={80} ta="center">
                    {tCommon('actions')}
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {speakers.speakers.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>
                      <Text size="sm">{s.name}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c="dimmed">
                        {s.samples}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="center">
                      <Tooltip label={t('voice.speakers.forgetTooltip')} withArrow>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={t('voice.speakers.forgetAria', { name: s.name })}
                          onClick={() => void handleSpeakerDelete(s.id)}
                        >
                          <IconX size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export { SettingsVoicePage };
