import { useEffect, useState } from 'react';
import { Alert, Button, Divider, Group, Kbd, Modal, Stack, Switch, Text } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCheck,
  IconDeviceFloppy,
  IconFolderOpen,
  IconKeyboard,
  IconRestore,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import {
  HAS_ANIMATION_SETTINGS,
  SHOW_IDLE_ANIMATIONS,
  SHOW_SPEECH_GESTURES,
  useAvatarAnimationStore,
} from '@renderer/store/useAvatarAnimationStore';

// Настройки режима компаньона (вызывается кнопкой Companion Settings в шапке).
// Тексты — i18n-неймспейс `layout` (companionSettings.*); подписи клавиш
// (Ctrl/Cmd/…) — не переводятся, это универсальные обозначения клавиатуры.
// Настройки:
//  1. Ресайз окна мышью (UI «Resizable window») + кнопка «Reset size» и уголки по углам
//     окна (UI «Show window corners»). Сохраняются сразу и применяются
//     реактивно; те же переключатели есть в контекстном меню компаньона, поэтому пока
//     модалка открыта, она слушает companion:windowOptionsChanged (иначе показала бы
//     устаревшее, в том числе серость кнопки сброса после ручного ресайза).
//  2. «Клик насквозь» (UI «Click-through») — окно-компаньон игнорирует мышь, клики уходят
//     приложениям под ним. Сохраняется сразу И применяется реактивно к уже запущенному
//     окну (setIgnoreMouseEvents в main). Пока включено, аватар нельзя перетаскивать —
//     сначала расставить, потом включать; модалка живёт в окне Home, выключить можно всегда.
//     Та же галочка есть в трее и в контекстном меню компаньона, поэтому
//     значение приходит вместе с настройками окна (companion:windowOptionsChanged).
//  3. Глобальная комбинация для one-shot разговора: нажал → компаньон слушает одну
//     реплику и сам завершает по концу речи (VAD). Комбинация persist'ится по явному
//     «Сохранить»; если компаньон запущен — применяется сразу (перерегистрация
//     globalShortcut в main).

// Настройки окна (сквозные клики/ресайз/уголки/масштаб) — тип из API на window
// (preload/api/companion.ts).
type WindowOptions = Awaited<ReturnType<typeof window.electronCompanion.getWindowOptions>>;

interface CompanionSettingsModalProps {
  opened: boolean;
  onClose: () => void;
}

// Человекочитаемые подписи модификаторов для Kbd (accelerator → ярлык).
const KEY_LABELS: Record<string, string> = {
  Control: 'Ctrl',
  Super: 'Cmd',
  Alt: 'Alt',
  Shift: 'Shift',
};

function prettyKey(part: string): string {
  return KEY_LABELS[part] ?? part;
}

// KeyboardEvent → Electron accelerator. Требуем хотя бы один модификатор (чтобы
// глобальный хоткей не ловил случайные одиночные клавиши во время работы).
function eventToAccelerator(e: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');

  const code = e.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (code === 'Space') key = 'Space';
  else {
    const map: Record<string, string> = {
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Comma: ',',
      Period: '.',
      Slash: '/',
      Backslash: '\\',
      Minus: '-',
      Equal: '=',
      Backquote: '`',
      Semicolon: ';',
      Quote: "'",
      BracketLeft: '[',
      BracketRight: ']',
    };
    key = map[code] ?? null;
  }

  if (!key) return null;
  if (mods.length === 0) return null; // обязательно с модификатором
  return [...mods, key].join('+');
}

function AvatarAnimationSettings(): React.JSX.Element {
  const { t } = useTranslation('layout', { keyPrefix: 'companionSettings' });
  const { settings, saving, failed, change, bodyFailure, receiver } = useAvatarAnimationStore();
  const [opening, setOpening] = useState(false);
  const [folderError, setFolderError] = useState(false);

  const openFolder = async (): Promise<void> => {
    setOpening(true);
    setFolderError(false);
    try {
      setFolderError(!(await window.electronIdleAnimations.open()));
    } catch {
      setFolderError(true);
    } finally {
      setOpening(false);
    }
  };

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {t('animation')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('animationHint')}
      </Text>
      {SHOW_SPEECH_GESTURES && (
        <Switch
          label={t('speechGestures')}
          checked={settings?.openAniGesturesEnabled ?? false}
          disabled={!settings || saving}
          onChange={(e) => void change('openAniGesturesEnabled', e.currentTarget.checked)}
        />
      )}
      {__UVI_OPENANI__ && bodyFailure && settings?.openAniGesturesEnabled && (
        <>
          <Text size="xs" c="red" role="alert">
            {t(`gestureError.${bodyFailure}`)}
          </Text>
          <Button
            size="xs"
            variant="default"
            disabled={saving}
            onClick={() => window.electronOpenAni?.receiver(settings.profileId, receiver, true)}
          >
            {t('retryGestures')}
          </Button>
        </>
      )}
      {SHOW_IDLE_ANIMATIONS && (
        <>
          <Switch
            label={t('idleAnimations')}
            checked={settings?.idleAnimationsEnabled ?? false}
            disabled={!settings || saving}
            onChange={(e) => void change('idleAnimationsEnabled', e.currentTarget.checked)}
          />
          <Text size="xs" c="dimmed">
            {t('idleFolderHint')}
          </Text>
          <Button
            variant="default"
            size="xs"
            leftSection={<IconFolderOpen size={16} />}
            loading={opening}
            onClick={() => void openFolder()}
          >
            {t('openIdleFolder')}
          </Button>
          {folderError && (
            <Text size="xs" c="red" role="alert">
              {t('idleFolderError')}
            </Text>
          )}
        </>
      )}
      {failed && (
        <Text size="xs" c="red" role="alert">
          {t('animationError')}
        </Text>
      )}
    </Stack>
  );
}

function CompanionSettingsModal({
  opened,
  onClose,
}: CompanionSettingsModalProps): React.JSX.Element {
  const { t } = useTranslation('layout');

  // «Клик насквозь»: сохраняется сразу и реактивно применяется к запущенному окну.
  const [clickThrough, setClickThrough] = useState(false);

  // Ресайз мышью, уголки и запомненный масштаб (1 — сбрасывать нечего).
  const [resizable, setResizable] = useState(false);
  const [showCorners, setShowCorners] = useState(false);
  const [interactionReplies, setInteractionReplies] = useState(true);
  const [scale, setScale] = useState(1);

  // Сохранённая (persist) комбинация и «черновик» в процессе редактирования.
  const [savedAccel, setSavedAccel] = useState<string>('');
  const [draftAccel, setDraftAccel] = useState<string>('');
  const [recording, setRecording] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  // Загрузить текущие настройки при открытии. Эффект только синхронизируется с
  // внешней системой (electron-store); setState — в async-колбэках (не синхронно в
  // теле эффекта, иначе каскадный ре-рендер). Сброс транзиентного UI — в handleClose.
  useEffect(() => {
    if (!opened) return undefined;
    let cancelled = false;
    window.electronCompanion
      .getHotkey()
      .then((accel) => {
        if (cancelled) return;
        setSavedAccel(accel);
        setDraftAccel(accel);
      })
      .catch((err) => console.error('[CompanionSettings] getHotkey failed:', err));
    const applyWindowOptions = (options: WindowOptions): void => {
      if (cancelled) return;
      setClickThrough(options.clickThrough);
      setResizable(options.resizable);
      setShowCorners(options.showCorners);
      setInteractionReplies(options.interactionReplies);
      setScale(options.scale);
    };
    const offWindowOptions = window.electronCompanion.onWindowOptionsChanged(applyWindowOptions);
    window.electronCompanion
      .getWindowOptions()
      .then(applyWindowOptions)
      .catch((err) => console.error('[CompanionSettings] getWindowOptions failed:', err));
    return () => {
      cancelled = true;
      offWindowOptions();
    };
  }, [opened]);

  // Тогл «клик насквозь» — сразу пишем; main персистит, реактивно применяет к
  // запущенному окну (setIgnoreMouseEvents) и рассылает новое состояние. UI —
  // оптимистично.
  const changeClickThrough = (enabled: boolean): void => {
    setClickThrough(enabled);
    void window.electronCompanion
      .setClickThrough(enabled)
      .catch((err) => console.error('[CompanionSettings] setClickThrough failed:', err));
  };

  // Ресайз и уголки — сразу пишем; main персистит, применяет к запущенному окну и
  // рассылает новое состояние (оно же вернётся сюда событием). UI — оптимистично.
  const changeResizable = (enabled: boolean): void => {
    setResizable(enabled);
    void window.electronCompanion
      .setResizable(enabled)
      .catch((err) => console.error('[CompanionSettings] setResizable failed:', err));
  };

  const changeShowCorners = (enabled: boolean): void => {
    setShowCorners(enabled);
    void window.electronCompanion
      .setShowCorners(enabled)
      .catch((err) => console.error('[CompanionSettings] setShowCorners failed:', err));
  };

  const resetScale = (): void => {
    void window.electronCompanion
      .resetScale()
      .catch((err) => console.error('[CompanionSettings] resetScale failed:', err));
  };

  // Закрытие модалки: гасим запись/алерты и откатываем несохранённый черновик к
  // сохранённой комбинации — закрытие без явного «Сохранить комбинацию» не должно
  // ничего применять, а кнопка при следующем открытии снова показывает «Изменить
  // комбинацию». setState в event-хендлере (не в эффекте) — без каскадных ре-рендеров.
  const handleClose = (): void => {
    setRecording(false);
    setSaved(false);
    setFailed(false);
    setDraftAccel(savedAccel);
    onClose();
  };

  // Захват новой комбинации: ждём keydown с модификатором + основной клавишей.
  // На время записи снимаем глобальный шорткат (companion:pauseHotkey), иначе
  // текущая комбинация перехватывается ОС и не доходит сюда (нельзя её перезаписать).
  useEffect(() => {
    if (!recording) return undefined;
    void window.electronCompanion.pauseHotkey();
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(false);
        return;
      }
      const accel = eventToAccelerator(e);
      if (accel) {
        setDraftAccel(accel);
        setSaved(false);
        setFailed(false);
        setRecording(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      // Вернуть глобальный шорткат (main зарегистрирует, только если компаньон открыт).
      void window.electronCompanion.resumeHotkey();
    };
  }, [recording]);

  const dirty = draftAccel !== savedAccel;
  const parts = draftAccel ? draftAccel.split('+') : [];

  const save = async (): Promise<void> => {
    const res = await window.electronCompanion.setHotkey(draftAccel);
    if (res.ok) {
      setSavedAccel(draftAccel);
      setSaved(true);
      setFailed(false);
    } else {
      // Комбинацию не удалось занять глобально (держит система/другое приложение) —
      // она НЕ сохранена. Показываем предупреждение, draft оставляем как есть.
      setFailed(true);
      setSaved(false);
    }
  };

  return (
    <Modal opened={opened} onClose={handleClose} title={t('companionSettings.title')} centered>
      <Stack gap="md">
        {HAS_ANIMATION_SETTINGS && (
          <>
            <AvatarAnimationSettings />
            <Divider />
          </>
        )}
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="nowrap">
            <Text size="sm" fw={500}>
              {t('companionSettings.resizable')}
            </Text>
            <Switch
              checked={resizable}
              onChange={(e) => changeResizable(e.currentTarget.checked)}
              aria-label={t('companionSettings.resizable')}
            />
          </Group>
          <Text size="xs" c="dimmed">
            {t('companionSettings.resizableHint')}
          </Text>
          {/* Сброс не зависит от переключателя: размер запоминается и при выключенном
              ресайзе, серой кнопка становится, только когда масштаб уже 1:1. */}
          <Button
            variant="default"
            size="xs"
            leftSection={<IconRestore size={16} />}
            onClick={resetScale}
            disabled={scale === 1}
          >
            {t('companionSettings.resetSize')}
          </Button>
        </Stack>

        <Divider />

        <Group justify="space-between" align="center" wrap="nowrap">
          <Text size="sm" fw={500}>
            {t('companionSettings.showCorners')}
          </Text>
          <Switch
            checked={showCorners}
            onChange={(e) => changeShowCorners(e.currentTarget.checked)}
            aria-label={t('companionSettings.showCorners')}
          />
        </Group>

        <Divider />

        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="nowrap">
            <Text size="sm" fw={500}>
              {t('companionSettings.clickThrough')}
            </Text>
            <Switch
              checked={clickThrough}
              onChange={(e) => changeClickThrough(e.currentTarget.checked)}
              aria-label={t('companionSettings.clickThrough')}
            />
          </Group>
          <Text size="xs" c="dimmed">
            {t('companionSettings.clickThroughHint')}
          </Text>
        </Stack>
        <Divider />
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="nowrap">
            <Text size="sm" fw={500}>
              {t('companionSettings.interactionReplies')}
            </Text>
            <Switch
              checked={interactionReplies}
              onChange={(e) => {
                const enabled = e.currentTarget.checked;
                setInteractionReplies(enabled);
                void window.electronCompanion.setInteractionReplies(enabled).catch((err) => {
                  setInteractionReplies(!enabled);
                  console.error('[CompanionSettings] Failed to save interaction replies:', err);
                });
              }}
              aria-label={t('companionSettings.interactionReplies')}
            />
          </Group>
          <Text size="xs" c="dimmed">
            {t('companionSettings.interactionRepliesHint')}
          </Text>
        </Stack>

        <Divider />

        <Stack gap="xs">
          {/* Секция по образцу остальных: заголовок, справа — текущая
              комбинация (или приглашение нажать её во время записи), ниже — подсказка. */}
          <Group justify="space-between" align="center" gap="xs">
            <Text size="sm" fw={500}>
              {t('companionSettings.shortcut')}
            </Text>
            {recording ? (
              <Text size="sm" c="violet">
                {t('companionSettings.recording')}
              </Text>
            ) : parts.length ? (
              <Group gap={4}>
                {parts.map((p, i) => (
                  <Kbd key={`${p}-${i}`}>{prettyKey(p)}</Kbd>
                ))}
              </Group>
            ) : (
              <Text size="sm" c="dimmed">
                {t('companionSettings.notSet')}
              </Text>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {t('companionSettings.shortcutHint')}
          </Text>

          {/* Единая кнопка: «Изменить комбинацию» (UI «Change shortcut») → запись →
              «Сохранить комбинацию» (UI «Save shortcut»). Явное сохранение перенесено сюда
              (отдельной кнопки внизу нет): пока пользователь не нажал «Save shortcut», новая
              комбинация не пишется в electron-store. Закрытие модалки без сохранения сбрасывает
              черновик (handleClose + перезагрузка из getHotkey при следующем открытии). */}
          {dirty && !recording ? (
            <Button
              size="xs"
              leftSection={<IconDeviceFloppy size={16} />}
              onClick={() => void save()}
              disabled={!draftAccel}
            >
              {t('companionSettings.saveShortcut')}
            </Button>
          ) : (
            <Button
              variant="default"
              size="xs"
              leftSection={<IconKeyboard size={16} />}
              onClick={() => setRecording(true)}
              disabled={recording}
            >
              {t('companionSettings.changeShortcut')}
            </Button>
          )}

          {recording && (
            <Text size="xs" c="dimmed">
              {t('companionSettings.recordingHint')}
            </Text>
          )}

          {saved && (
            <Alert color="teal" icon={<IconCheck size={16} />} py="xs">
              {t('companionSettings.savedAlert')}
            </Alert>
          )}

          {failed && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />} py="xs">
              {t('companionSettings.failedAlert')}
            </Alert>
          )}
        </Stack>
      </Stack>
    </Modal>
  );
}

export { CompanionSettingsModal };
