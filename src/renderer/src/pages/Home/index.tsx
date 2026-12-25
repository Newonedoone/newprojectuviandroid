import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  LoadingOverlay,
  Stack,
  Text,
  ActionIcon,
  Tooltip,
  useComputedColorScheme,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconChevronLeft,
  IconDeviceDesktopCode,
  IconDeviceFloppy,
  IconMessagePlus,
  IconQuestionMark,
  IconRestore,
  IconRotate3d,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { AvatarTransform } from '@renderer/lib/avatar-engine';
import {
  getAvatarEngine,
  mountAvatar,
  unmountAvatar,
  useAvatarStore,
} from '@renderer/store/useAvatarStore';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useCompanionStore } from '@renderer/store/useCompanionStore';
import { useSessionStore } from '@renderer/store/useSessionStore';
import { ControlBar } from './ControlBar';
import { AvatarLoader } from './AvatarLoader';
import { EditHelpModal } from './EditHelpModal';
import { HomeSubtitles } from './Subtitles';
import { OnboardingInvite } from '@renderer/components/onboarding/OnboardingInvite';
import classes from './Home.module.scss';

// Тёмный фон сцены чуть темнее панели навигации.
// Светлая —
// gray-1 темы: «углубление» относительно body светлой схемы (#fbfbfb).
// Синхронизировано с light-dark() в Home.module.scss.
const CANVAS_BG = { dark: '#070609', light: '#efeff1' } as const;

function HomePage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `home`; тело ошибки загрузки модели
  // приходит из движка как есть и не переводится.
  const { t } = useTranslation('home');
  const containerRef = useRef<HTMLDivElement>(null);
  const loading = useAvatarStore((s) => s.loading);
  const error = useAvatarStore((s) => s.error);
  // Пока аватар в компаньоне, на Home видны заглушка и ControlBar.
  const companionActive = useCompanionStore((s) => s.active);
  const companionLoading = useCompanionStore((s) => s.loading);
  // Режим редактирования положения/масштаба модели (drag — вращение, ПКМ/Shift —
  // вертикаль, колесо — масштаб). Пока активен — агент приостановлен.
  const [editing, setEditing] = useState(false);
  // Модалка-справка режима редактирования (иконка «?» в стеке editActions).
  const [helpOpened, setHelpOpened] = useState(false);
  // Снимок transform на входе в режим — для отката кнопкой «назад» (без сохранения).
  const entryTransformRef = useRef<AvatarTransform | null>(null);

  const setSuspended = useAssistantStore((s) => s.setSuspended);
  // Пока идёт ход агента — старт новой сессии запрещён (ход атомарен).
  const busy = useAssistantStore((s) => s.busy);
  // Глобальный Mute озвучки — иконка в правом верхнем стеке.
  const muted = useAssistantStore((s) => s.muted);
  const setMuted = useAssistantStore((s) => s.setMuted);
  // При включении озвучки проверяем доступность TTS.
  const gateModule = useAssistantStore((s) => s.gateModule);
  const newSession = useSessionStore((s) => s.newSession);
  // Резолвнутая схема ('auto' → фактическая) для подложки канваса и оверлея;
  // без getInitialValueInEffect — цвет нужен сразу, не после первого рендера.
  const colorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: false });

  // При запуске компаньона useCompanionStore освобождает движок с любой страницы.
  // При возврате на Home или закрытии компаньона восстанавливаем его здесь.
  useEffect(() => {
    const container = containerRef.current;
    if (companionActive || !container) return undefined;
    mountAvatar(container);

    return () => {
      // При уходе со страницы или запуске компаньона отменяем несохранённую
      // правку. К этому моменту движок уже может быть освобождён.
      if (entryTransformRef.current) {
        const engine = getAvatarEngine();
        engine?.setEditMode(false);
        engine?.setModelTransform(entryTransformRef.current);
        entryTransformRef.current = null;
        setEditing(false);
        useAssistantStore.getState().setSuspended(false);
      }
      unmountAvatar();
    };
  }, [companionActive]);

  // Подложка рендера следует за темой. companionActive в deps: выход из режима
  // компаньона пересоздаёт движок (эффект выше) — свежему инстансу с дефолтным
  // тёмным clearColor цвет применяется заново. На первом mount движок уже создан
  // (эффекты выполняются по порядку объявления).
  useEffect(() => {
    if (!companionActive) getAvatarEngine()?.setBackgroundColor(CANVAS_BG[colorScheme]);
  }, [colorScheme, companionActive]);

  const startEditing = (): void => {
    const engine = getAvatarEngine();
    if (!engine) return;
    entryTransformRef.current = engine.getModelTransform();
    setSuspended(true);
    engine.setEditMode(true);
    setEditing(true);
  };

  // Дискета: persist текущего transform в electron-store и выход из режима.
  const saveAndExitEditing = (): void => {
    const engine = getAvatarEngine();
    if (!engine) return;
    engine.setEditMode(false);
    window.electronAvatar
      .setTransform(engine.getModelTransform())
      .catch((err) => console.error('[Home] Failed to save avatar transform:', err));
    entryTransformRef.current = null;
    setSuspended(false);
    setEditing(false);
  };

  // «Назад»: выход без сохранения — откат к положению на момент входа в режим.
  const cancelEditing = (): void => {
    const engine = getAvatarEngine();
    if (!engine) return;
    engine.setEditMode(false);
    if (entryTransformRef.current) engine.setModelTransform(entryTransformRef.current);
    entryTransformRef.current = null;
    setSuspended(false);
    setEditing(false);
  };

  return (
    <div id="canvas-container" ref={containerRef} className={classes.canvasContainer}>
      <LoadingOverlay
        visible={loading && !companionActive}
        overlayProps={{ color: CANVAS_BG[colorScheme], backgroundOpacity: 0.85, blur: 2 }}
        // Плавный выход: заодно прячет самые дёрганые кадры первого рендера
        // (компиляция шейдеров) — резкое исчезновение попадало ровно на них.
        transitionProps={{ transition: 'fade', duration: 500 }}
        loaderProps={{
          children: (
            <Stack align="center" gap="sm">
              <AvatarLoader />
              {/* Процентов прогресса тут не бывает: аватар грузится байтами через
                  IPC → parse(), onLoadProgress движка стреляет только на URL-пути
                  (реликт DEFAULT_MODEL_URL) — подпись статичная. */}
              <Text size="sm" c="dimmed">
                {t('loadingAvatar')}
              </Text>
            </Stack>
          ),
        }}
      />
      {error && (
        <Alert
          className={classes.errorAlert}
          color="red"
          icon={<IconAlertTriangle size={16} />}
          title={t('loadError')}
        >
          {error}
        </Alert>
      )}
      {companionActive && (
        <div className={classes.companionMask}>
          {companionLoading ? (
            <Stack align="center" gap="sm">
              <AvatarLoader />
              <Text size="sm" c="dimmed">
                {t('companion.starting')}
              </Text>
            </Stack>
          ) : (
            <Stack align="center" gap="xs">
              <IconDeviceDesktopCode size={40} color="var(--mantine-primary-color-filled)" />
              <Text fw={600}>{t('companion.running')}</Text>
              <Text size="sm" c="dimmed" maw={320} ta="center">
                {t('companion.runningHint')}
              </Text>
            </Stack>
          )}
        </div>
      )}
      {/* Субтитры: текст ответа поверх аватара, над ControlBar.
          В режиме редактирования спрятаны (там свой UI и агент на паузе); при
          активном компаньоне их показывает окно-компаньон, а не Home. */}
      {!editing && !companionActive && <HomeSubtitles />}
      {/* Инвайт онбординга: виден только при полностью ненастроенных
          модулях; в режимах редактирования/компаньона спрятан принудительно. */}
      <OnboardingInvite hidden={editing || companionActive} />
      <ControlBar disabled={editing} />
      {!editing && !companionActive && (
        <Tooltip label={busy ? t('session.waitReply') : t('session.new')} position="right">
          <ActionIcon
            className={classes.sessionAction}
            variant="filled"
            color="gray.9"
            disabled={busy}
            onClick={() => newSession()}
            aria-label={t('session.new')}
          >
            {/* Значок сообщения отличает новую сессию от кнопки добавления вложения. */}
            <IconMessagePlus size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {editing && (
        <Tooltip label={t('edit.exit')} position="right">
          <ActionIcon
            className={classes.backAction}
            variant="filled"
            color="gray.9"
            onClick={cancelEditing}
            aria-label={t('edit.exit')}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      <Stack className={classes.editActions} gap="xs">
        {!companionActive && (
          <Tooltip label={editing ? t('edit.save') : t('edit.start')} position="left">
            <ActionIcon
              variant="filled"
              color={editing ? 'violet' : 'gray.9'}
              disabled={loading || !!error}
              onClick={editing ? saveAndExitEditing : startEditing}
              aria-label={editing ? t('edit.saveAria') : t('edit.startAria')}
            >
              {editing ? <IconDeviceFloppy size={18} /> : <IconRotate3d size={18} />}
            </ActionIcon>
          </Tooltip>
        )}
        {!companionActive && editing && (
          <>
            <Tooltip label={t('edit.reset')} position="left">
              <ActionIcon
                variant="filled"
                color="gray.9"
                onClick={() => getAvatarEngine()?.resetModelTransform()}
                aria-label={t('edit.resetAria')}
              >
                <IconRestore size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('edit.help')} position="left">
              <ActionIcon
                variant="filled"
                color="gray.9"
                onClick={() => setHelpOpened(true)}
                aria-label={t('edit.helpAria')}
              >
                <IconQuestionMark size={18} />
              </ActionIcon>
            </Tooltip>
          </>
        )}
        {/* Озвучка доступна и при запущенном компаньоне. При редактировании
            положения аватара на её месте показываем кнопки редактора. */}
        {!editing && (
          <Tooltip
            label={muted ? t('mute.voiceOffTooltip') : t('mute.voiceOnTooltip')}
            position="left"
          >
            <ActionIcon
              variant="filled"
              color="gray.9"
              // Гейт TTS — только на пути СНЯТИЯ mute (включить голос без активного
              // TTS нельзя — модалка); замьютиться можно всегда, TTS для этого не
              // нужен (это и есть переход в текстовый режим).
              onClick={() => {
                if (muted && gateModule('tts')) return;
                setMuted(!muted);
              }}
              aria-label={muted ? t('mute.enableVoice') : t('mute.muteVoice')}
            >
              {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
            </ActionIcon>
          </Tooltip>
        )}
      </Stack>
      <EditHelpModal opened={helpOpened} onClose={() => setHelpOpened(false)} />
    </div>
  );
}

export { HomePage };
