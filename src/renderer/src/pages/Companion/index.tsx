import { readLipWeights } from '@renderer/lib/lipsync';
import { createBodyLayer } from '@renderer/lib/openani';
import { useEffect, useRef, useState } from 'react';
import {
  createAvatarEngine,
  type AvatarAudioProvider,
  type AvatarEngine,
} from '@renderer/lib/avatar-engine';
import { loadSelectedAvatar } from '@renderer/lib/avatar-model';
import {
  getAnimationSettings,
  HAS_ANIMATION_SETTINGS,
  SHOW_IDLE_ANIMATIONS,
} from '@renderer/store/useAvatarAnimationStore';
import { RemoteSpeechClock } from '@renderer/lib/speech-clock';
import { bindIdlePlayer } from '@renderer/lib/idle-player';
import { registerAnimationTarget } from '@renderer/lib/animation-client';
import { SubtitlesOverlay } from '@renderer/components/Subtitles/SubtitlesOverlay';
import { observeCursor } from './cursor';
import { bindCompanionInput } from './input';
import { AvatarPicker } from '@renderer/lib/interaction/picker';
import { InteractionLayer } from '@renderer/lib/interaction/layer';
import classes from './Companion.module.scss';

// Окно-компаньон: отдельный renderer-процесс (?mode=companion). Рендерит тот же
// VRM-аватар на прозрачном фоне, поверх всех окон, перетаскиваемым по рабочему
// столу. Пропорции окна повторяют полный кадр Home.
// Окно намеренно «чистое» — только аватар, без кнопок; лоадер запуска живёт в окне
// Home, закрыть окно можно оттуда (Stop Companion) или пунктом контекстного меню по
// правому клику — меню целиком показывает main (ipc/companion.ts). Оверлеев два:
// субтитры: текст и стиль прокидывает Home (companion:subtitle,
// см. lib/companion-link.ts) — тут ни сторов, ни MantineProvider нет,
// SubtitlesOverlay самодостаточен; и уголки по углам окна (настройка Show window
// corners) — метки, где кончается прозрачное окно.
//
// Своего System 2/аудио-шины тут нет: аудио для липсинка/реакций покадрово
// прокидывается из окна Home (companion:audioFrame). Управление (микрофон/чат)
// остаётся на ControlBar окна Home — настройки сквозные.

// Кадр субтитров — тип из API на window (единый источник — preload/api/companion.ts).
type SubtitleFrame = Parameters<Parameters<typeof window.electronCompanion.onSubtitle>[0]>[0];
const options = new URLSearchParams(location.search);
const pointer = options.get('pointer') === '1';
const seat = options.get('seat') === '1';
const dock = options.get('dock') === '1';

function CompanionPage(): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const resizeEnabled = useRef(false);
  const [subtitle, setSubtitle] = useState<SubtitleFrame | null>(null);
  const [showCorners, setShowCorners] = useState(false);
  const hasCaption = !!subtitle?.text;

  // С обеих сторон убираем столько, сколько ушло за ближайший край экрана.
  // Дальше min-width удерживает ширину, и текст уходит за край вместе с моделью.
  useEffect(() => {
    const frame = captionRef.current;
    if (!hasCaption || !frame) return undefined;
    return window.electronCompanion.onSubtitleInsets(([top, right, bottom, left]) => {
      frame.style.inset = `${top}px 0 ${bottom}px`;
      frame.style.width = `calc(100% - ${2 * Math.max(left, right)}px)`;
    });
  }, [hasCaption]);

  // Субтитры: подписка на пуши Home + начальный кадр из кэша main (стартовые пуши
  // уходят, пока окно ещё грузится, — живой подписке они не достаются).
  useEffect(() => {
    const off = window.electronCompanion.onSubtitle(setSubtitle);
    void window.electronCompanion
      .getSubtitle()
      .then((initial) => {
        // Живой пуш мог успеть раньше ответа invoke — не затираем свежее старым.
        if (initial) setSubtitle((current) => current ?? initial);
      })
      .catch(() => undefined);
    return () => {
      off();
    };
  }, []);

  // Уголки: настройка применяется на лету (меняют её модалка на Home и контекстное
  // меню). Начальное значение запрашиваем сами — рассылка до загрузки окна теряется;
  // если живое событие успело раньше ответа, оно свежее — ответ не применяем.
  useEffect(() => {
    let live = false;
    const off = window.electronCompanion.onWindowOptionsChanged((options) => {
      live = true;
      setShowCorners(options.showCorners);
      resizeEnabled.current = options.resizable;
    });
    void window.electronCompanion
      .getWindowOptions()
      .then((options) => {
        if (!live) {
          setShowCorners(options.showCorners);
          resizeEnabled.current = options.resizable;
        }
      })
      .catch(() => undefined);
    return () => {
      off();
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    // Прозрачный фон окна: гасим возможный непрозрачный bg от глобальных стилей
    // (Mantine CSS подгружается статическим импортом App), чтобы окно было сквозным.
    const prevBodyBg = document.body.style.background;
    const prevHtmlBg = document.documentElement.style.background;
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';

    // Последний кадр аудио из окна Home — источник липсинка/реакций для движка.
    let lastFrame: Parameters<typeof window.electronCompanion.pushAudioFrame>[0] = {
      timeDomain: null,
      isSpeaking: false,
      isRealAudio: false,
      busy: false,
      attention: 'none',
    };

    const clock = new RemoteSpeechClock();
    const offClock = window.electronAgent.onSpeechPosition((position) => {
      clock.update(position, performance.now());
    });
    const audioProvider: AvatarAudioProvider = {
      getSpeechPosition: () => clock.read(performance.now()),
      isSpeaking: () => lastFrame.isSpeaking,
      isConversationBusy: () => lastFrame.busy,
      isRealAudio: () => lastFrame.isRealAudio,
      getTimeDomainData: () => lastFrame.timeDomain,
      getUserAttention: () => lastFrame.attention,
    };

    const offAudio = window.electronCompanion.onAudioFrame((frame) => {
      lastFrame = frame;
    });

    // Сообщить окну Home, что компаньон отрисован (готов или ошибка) — снять его
    // лоадер «Запуск компаньона…». Шлём один раз.
    let disposed = false;
    let readyNotified = false;
    const notifyReady = (success: boolean): void => {
      if (disposed || readyNotified) return;
      readyNotified = true;
      void window.electronCompanion.notifyReady(success);
    };

    const cursor = observeCursor(container, pointer ? new AvatarPicker() : undefined);
    let layer: InteractionLayer | undefined;
    let input: ReturnType<typeof bindCompanionInput> | undefined;
    const engine: AvatarEngine = createAvatarEngine(container, {
      onAfterRender: (...args) => {
        cursor.onAfterRender(...args);
        input?.syncClip();
        input?.checkSeatEdges(args[0]);
        layer?.updateFraming(
          args[1],
          container.clientWidth,
          container.clientHeight,
          engine.getActiveClipName() !== null,
        );
      },
      createInteractionLayer: pointer
        ? (human, model) => {
            layer = new InteractionLayer(
              human,
              model,
              seat ? window.electronCompanion.reportSeatProbe : undefined,
            );
            return layer;
          }
        : undefined,
      audio: audioProvider,
      readLipWeights,
      createBodyLayer: __UVI_OPENANI__ ? createBodyLayer : undefined,
      getAnimationSettings: HAS_ANIMATION_SETTINGS ? getAnimationSettings : undefined,
      transparent: true,
      // Компаньон должен жить полным FPS, даже когда фокус в другом приложении
      // (по умолчанию движок роняет FPS до unfocusedFPS у неактивного окна).
      config: { render: { idleWhenUnfocused: false } },
      onLoaded: () => notifyReady(true),
      onLoadError: () => notifyReady(false),
    });
    if (pointer) {
      input = bindCompanionInput(container, {
        pick: cursor.pick,
        resizeEnabled: dock ? () => resizeEnabled.current : undefined,
        explicit: () => engine.getActiveClipName() !== null,
        layer: () => layer,
        input: window.electronCompanion.input,
        onInput: window.electronCompanion.onInput,
      });
    }

    // Движок компаньона — цель для VRMA-клипов агента (домен `animations:`):
    // пока компаньон активен, аватар живёт здесь (движок Home задиспожен).
    const unregisterAnimations = registerAnimationTarget(() => engine);
    const idleApi = window.electronIdleAnimations;
    const idle = SHOW_IDLE_ANIMATIONS
      ? bindIdlePlayer(engine, idleApi, (event) => idleApi.report(event))
      : null;
    const offIdle = idle && idleApi.onCommand(idle.command);

    // Восстанавливаем положение до загрузки модели, чтобы первый кадр совпал с Home.
    (async (): Promise<void> => {
      try {
        const saved = await window.electronAvatar.getTransform();
        if (disposed) return;
        if (saved) {
          engine.setModelTransform(saved);
          container.style.setProperty('--avatar-scale', String(engine.getModelTransform().scale));
        }
      } catch (err) {
        console.error('[Companion] Failed to restore transform:', err);
      }
      // Грузим текущий выбранный аватар (тот же, что на Home). Смена аватара в
      // каталоге подхватывается при следующем открытии компаньона.
      // Ошибка IPC до loadModel тоже завершает ожидание в Home.
      if (!disposed) void loadSelectedAvatar(engine).catch(() => notifyReady(false));
    })();

    return () => {
      disposed = true;
      offAudio();
      offClock();
      unregisterAnimations();
      offIdle?.();
      idle?.dispose();
      input?.dispose();
      cursor.dispose();
      engine.dispose();
      document.body.style.background = prevBodyBg;
      document.documentElement.style.background = prevHtmlBg;
    };
  }, []);

  return (
    <div ref={containerRef} className={classes.root} data-pointer={pointer}>
      {/* React-оверлей соседствует с канвасом, который движок добавляет в этот же
          контейнер, — тот же паттерн, что на Home (canvas-container + оверлеи). */}
      {subtitle?.text && (
        <div
          ref={captionRef}
          className={classes.captionFrame}
          style={{ fontSize: subtitle.fontSize }}
        >
          <SubtitlesOverlay
            text={subtitle.text}
            hiding={subtitle.hiding}
            fontSize={subtitle.fontSize}
            color={subtitle.color}
            bottomOffset="20px"
          />
        </div>
      )}
      {showCorners && (
        <>
          <span className={`${classes.corner} ${classes.topLeft}`} aria-hidden />
          <span className={`${classes.corner} ${classes.topRight}`} aria-hidden />
          <span className={`${classes.corner} ${classes.bottomLeft}`} aria-hidden />
          <span className={`${classes.corner} ${classes.bottomRight}`} aria-hidden />
        </>
      )}
    </div>
  );
}

export { CompanionPage };
