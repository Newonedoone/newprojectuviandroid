import { useEffect, useState } from 'react';
import { Button } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useDebouncedValue } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { useAvatarStore } from '@renderer/store/useAvatarStore';
import { useModulesStore } from '@renderer/store/useModulesStore';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import { SpeechBubble } from './SpeechBubble';
import classes from './OnboardingInvite.module.scss';

// Приглашение на Home появляется, пока ни в одном модуле не выбран провайдер.
// Закрытие действует до следующего открытия Home. Кнопка UI «Setup assistant»
// запускает тот же мастер, что и в UI «Modules».
//
// Позицию задаём относительно исходного кадра с аватаром. До стабилизации
// камеры живые замеры ненадёжны. После загрузки даём время увидеть аватар.
const SHOW_DELAY_MS = 1800;
/** Длительность анимации ухода пузыря (= bubble-leave в SpeechBubble.module.scss). */
const LEAVE_MS = 200;

interface OnboardingInviteProps {
  /** Принудительно спрятать (режим редактирования положения, режим компаньона). */
  hidden?: boolean;
}

function OnboardingInvite({ hidden = false }: OnboardingInviteProps): React.JSX.Element | null {
  const { t } = useTranslation('onboarding');
  const { t: tModules } = useTranslation('modules');
  const modules = useModulesStore((s) => s.modules);
  const refresh = useModulesStore((s) => s.refresh);
  const avatarLoading = useAvatarStore((s) => s.loading);
  const avatarError = useAvatarStore((s) => s.error);
  const wizardOpen = useOnboardingStore((s) => s.wizardOpen);
  const openWizard = useOnboardingStore((s) => s.openWizard);
  // «✕» — до размонтирования страницы (следующий заход на Home покажет снова).
  const [dismissed, setDismissed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // «Устаканивание» после маунта страницы: ждём два РЕАЛЬНО отрисованных кадра
  // (double-rAF) + короткий буфер. Возврат на Home резюмит Three.js-движок, и
  // тяжёлые первые кадры замораживали pop-in пузыря полупрозрачным (тот же
  // эффект, что был у fade-out модалки). rAF-цепочка адаптивна: занят main
  // thread — ожидание растягивается ровно на время джанка, свободен — ~150 мс.
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    let raf2 = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = setTimeout(() => setSettled(true), 150);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (timer !== null) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (modules === null) void refresh();
  }, [modules, refresh]);

  // Пауза после загрузки: loading, «задержанный» дебаунсом, — пока он не догнал
  // фактический false, модель «живёт» в кадре без инвайта. Перезагрузка модели
  // (смена аватара) взводит паузу заново; на повторных заходах на Home с давно
  // загруженной моделью инвайт показывается сразу (пауза привязана к загрузке,
  // а не к навигации).
  const [settledLoading] = useDebouncedValue(avatarLoading, SHOW_DELAY_MS);
  const delayPassed = !avatarLoading && !settledLoading;

  // «Не настроено»: ни у одного модуля нет активного провайдера (записи в
  // списках могут быть — без выбранного пайплайн всё равно не работает).
  const notConfigured =
    modules !== null &&
    modules.stt.selectedId === null &&
    modules.llm.selectedId === null &&
    modules.tts.selectedId === null;

  const visible =
    notConfigured &&
    !dismissed &&
    !hidden &&
    !wizardOpen &&
    !avatarLoading &&
    avatarError === null &&
    delayPassed &&
    settled;

  if (!visible) return null;

  // Уход с анимацией: класс leaving → по таймеру реальное действие (дальше
  // visible сам станет false — dismissed либо wizardOpen).
  const handleDismiss = (): void => {
    setLeaving(true);
    setTimeout(() => {
      setDismissed(true);
      setLeaving(false);
    }, LEAVE_MS);
  };

  const handleStart = (): void => {
    setLeaving(true);
    setTimeout(() => {
      openWizard();
      setLeaving(false);
    }, LEAVE_MS);
  };

  return (
    <div className={classes.invite}>
      <SpeechBubble
        text={t('invite.text')}
        typing
        speaker="Uvi"
        leaving={leaving}
        onDismiss={handleDismiss}
        actions={
          <Button
            size="xs"
            variant="outline"
            leftSection={<IconSparkles size={14} />}
            onClick={handleStart}
          >
            {tModules('setupAssistant')}
          </Button>
        }
      />
    </div>
  );
}

export { OnboardingInvite };
