import { useEffect } from 'react';
import { AppShell } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Outlet } from 'react-router-dom';
import NavbarContent from '@renderer/components/layout/NavbarContent';
import HeaderContent from '@renderer/components/layout/HeaderContent';
import PipelineErrorModal from '@renderer/components/PipelineErrorModal';
import { OnboardingModal } from '@renderer/components/onboarding/OnboardingModal';
import { initChatWindowHost } from '@renderer/lib/chat-window-link';
import { IS_ANDROID } from '@renderer/lib/platform';

function AppLayout(): React.JSX.Element {
  const [navigationOpened, navigation] = useDisclosure(false);

  // Home-сторона зеркала отдельного окна чата: насос кадров
  // состояния + исполнение команд окна. Идемпотентно (guard в самом модуле),
  // подписки живут весь срок окна — AppLayout примонтирован постоянно.
  useEffect(() => {
    if (IS_ANDROID) return;
    initChatWindowHost();
  }, []);

  return (
    // Хэдер 50px (было 48) — под двухстрочный заголовок с лого; на всех платформах он
    // же кастомный тайтлбар (нативный скрыт в window.ts, светофор/WCO-оверлей
    // спозиционированы под эту высоту). При изменении высоты синхронизировать
    // trafficLightPosition и высоту в вызове createThemedWindow в window.ts.
    <AppShell
      navbar={{
        width: 220,
        breakpoint: 'sm',
        collapsed: { mobile: !navigationOpened },
      }}
      header={{ height: 50 }}
    >
      <AppShell.Header>
        <HeaderContent
          navigationOpened={navigationOpened}
          onNavigationToggle={navigation.toggle}
        />
      </AppShell.Header>
      <AppShell.Navbar>
        <NavbarContent onNavigate={navigation.close} />
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
      {/* Глобальная модалка ошибок голосового пайплайна — поверх любой страницы. */}
      <PipelineErrorModal />
      {/* Мастер настройки провайдеров (онбординг) — тоже глобальный. */}
      <OnboardingModal />
    </AppShell>
  );
}

export default AppLayout;
