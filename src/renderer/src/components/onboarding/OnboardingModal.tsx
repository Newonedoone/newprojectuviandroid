import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useModulesStore } from '@renderer/store/useModulesStore';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import { WelcomeStage } from './WelcomeStage';
import { RecommendedFlow } from './RecommendedFlow';
import { TextOnlyFlow } from './TextOnlyFlow';
import { ManualChecklist } from './ManualChecklist';

// Мастер настройки провайдеров (онбординг). Модалка живёт в
// AppLayout (как PipelineErrorModal) — доступна с любой страницы; открытие —
// через useOnboardingStore (инвайт на Home, кнопка «Setup assistant» на
// Modules). Закрытие — ТОЛЬКО крестиком
// (closeOnClickOutside/closeOnEscape выключены): в мастер вводят ключи,
// случайный клик/Escape не должны его прятать. Прогресс (экран, шаг, поля)
// живёт в сторе и переживает закрытие — закрыл на полпути, открыл и продолжил;
// сброс на welcome — только после успешно применённого сетапа (closeWizard).

function OnboardingModal(): React.JSX.Element {
  const { t } = useTranslation('onboarding');
  const opened = useOnboardingStore((s) => s.wizardOpen);
  const closeWizard = useOnboardingStore((s) => s.closeWizard);
  const stage = useOnboardingStore((s) => s.stage);
  const setStage = useOnboardingStore((s) => s.setStage);
  const navigate = useNavigate();

  // Свежая карта модулей при каждом открытии: живые статусы Manual-чек-листа и
  // поиск своих setup-записей Recommended-пути должны видеть актуальное состояние.
  useEffect(() => {
    if (opened) void useModulesStore.getState().refresh();
  }, [opened]);

  // ПОСЛЕ exit-анимации: сначала навигация на Home (если просил экран успеха),
  // потом сброс завершённого прохода. Делать это в момент клика нельзя — сброс
  // переключал контент под ещё видимой модалкой, а маунт Home (резюм Three.js)
  // фризил её fade-out на пару секунд. Вешается на onExitTransitionEnd, а не на
  // transitionProps.onExited: свой transitionProps целиком заменяет дефолтный
  // (`fade-down`, 200 мс), и модалка открывалась бы запасной анимацией `pop` — с
  // масштабом, на котором плашка SegmentedControl (Mantine 9.3) меряется неверно.
  const handleExited = (): void => {
    const store = useOnboardingStore.getState();
    if (store.goHomeOnClose) navigate('/main');
    store.finalizeClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={closeWizard}
      title={t('wizardTitle')}
      size="lg"
      centered
      closeOnClickOutside={false}
      closeOnEscape={false}
      onExitTransitionEnd={handleExited}
    >
      {stage === 'welcome' && (
        <WelcomeStage
          onRecommended={() => setStage('recommended')}
          onTextOnly={() => setStage('textonly')}
          onManual={() => setStage('manual')}
          onSkip={closeWizard}
        />
      )}
      {stage === 'recommended' && (
        <RecommendedFlow onBack={() => setStage('welcome')} onClose={closeWizard} />
      )}
      {stage === 'textonly' && (
        <TextOnlyFlow onBack={() => setStage('welcome')} onClose={closeWizard} />
      )}
      {stage === 'manual' && (
        <ManualChecklist onBack={() => setStage('welcome')} onClose={closeWizard} />
      )}
    </Modal>
  );
}

export { OnboardingModal };
