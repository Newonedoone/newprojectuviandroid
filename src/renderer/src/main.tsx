import './assets/styles/main.scss';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import AppProviders from './AppProviders';
import { CompanionPage } from './pages/Companion';
import { ApprovalPage } from './pages/Approval';
import { ChatWindowPage } from './pages/ChatWindow';
import { initUiLanguage } from './i18n';
import { initAppMenuLabels } from './lib/app-menu-labels';
import { DEFAULT_CONFIG } from './lib/avatar-engine';
import { initLipSync } from './lib/lipsync';
import { initOpenAni } from './lib/openani';
import { initAnimationReceiver } from './lib/animation-receiver';
import { HAS_ANIMATION_SETTINGS, initAnimationSettings } from './store/useAvatarAnimationStore';

// Один index.html на несколько окон — ветвимся по маркеру ?mode=*:
//  - companion (см. main/ipc/companion.ts) — минимальный прозрачный вид аватара;
//  - approval (см. main/ipc/approval.ts) — окно подтверждения вызова инструмента
//    (свой MantineProvider, без роутера/AgentClient);
//  - chat (см. main/ipc/chat-window.ts) — отдельное окно
//    текстового чата, зеркало ChatPage (свой MantineProvider, без роутера;
//    AgentClient инертен — состояние приезжает кадрами от Home);
//  - иначе — основное приложение (AppProviders + роутер).
// Ветвление инлайним прямо в render (без именованного компонента) — иначе ESLint
// react-refresh ругается на компонент в файле-точке-входа без экспортов.
//
// i18n инициализируется импортом './i18n' ЗДЕСЬ, а не в AppProviders —
// переводы нужны и ветке approval, которая AppProviders не рендерит. Сохранённый
// язык применяется ДО первого рендера (один IPC-запрос settings:getUiLanguage),
// чтобы окно не мигало английским; initUiLanguage никогда не бросает.
const mode = new URLSearchParams(window.location.search).get('mode');

void initUiLanguage().then(() => {
  const formants = DEFAULT_CONFIG.audio.lipSync === 'formants';
  if (
    !window.__UVI_ANDROID__ &&
    (HAS_ANIMATION_SETTINGS || formants) &&
    (mode === null || mode === 'companion')
  ) {
    initAnimationSettings(mode === 'companion');
    if (mode === null) initAnimationReceiver();
    if (formants) initLipSync(mode === 'companion');
    if (__UVI_OPENANI__) initOpenAni(mode === 'companion');
  }
  // Подписи меню приложения на языке UI — только из окна Home (оно одно и живёт
  // весь срок приложения); язык к этому моменту уже резолвлен.
  if (mode === null) initAppMenuLabels();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {mode === 'companion' ? (
        <CompanionPage />
      ) : mode === 'approval' ? (
        <ApprovalPage />
      ) : mode === 'chat' ? (
        <ChatWindowPage />
      ) : (
        <AppProviders>
          <App />
        </AppProviders>
      )}
    </StrictMode>,
  );
});
