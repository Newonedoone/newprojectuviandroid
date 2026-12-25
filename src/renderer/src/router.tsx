import { createMemoryRouter, redirect } from 'react-router-dom';
import AppLayout from '@renderer/components/layout/AppLayout';

import { HomePage } from '@renderer/pages/Home';

import { ModulesPage } from '@renderer/pages/Modules';
import { ModuleDetail } from '@renderer/pages/Modules/ModuleDetail';
import { SearchDetailPage } from '@renderer/pages/Modules/search/SearchDetailPage';

import { AvatarsPage } from '@renderer/pages/Avatars';

import { CharacterPage } from '@renderer/pages/Character';
import { CharacterMyAgentPage } from '@renderer/pages/Character/MyAgentPage';
import { CharacterMePage } from '@renderer/pages/Character/MePage';
import { CharacterMemoryPage } from '@renderer/pages/Character/MemoryPage';

import { SchedulerPage } from '@renderer/pages/Scheduler';

import { ConnectorsPage } from '@renderer/pages/Connectors';

import { SkillsLayout } from '@renderer/pages/Skills';
import { SkillsTabs } from '@renderer/pages/Skills/SkillsTabs';
import { AddedPage } from '@renderer/pages/Skills/AddedPage';
import { ExplorePage } from '@renderer/pages/Skills/ExplorePage';
import { SkillEditorPage } from '@renderer/pages/Skills/SkillEditorPage';

import { SettingsPage } from '@renderer/pages/Settings';
import { SettingsSecurityPage } from '@renderer/pages/Settings/SecurityPage';
import { SettingsVoicePage } from '@renderer/pages/Settings/VoicePage';
import { SettingsAppearancePage } from '@renderer/pages/Settings/AppearancePage';
import { SettingsPrivacyPage } from '@renderer/pages/Settings/PrivacyPage';
import { SettingsToolsPage } from '@renderer/pages/Settings/ToolsPage';
import { SettingsApiPage } from '@renderer/pages/Settings/ApiPage';

import { HistoryLayout } from '@renderer/pages/History';
import { HistoryListPage } from '@renderer/pages/History/HistoryListPage';
import { ChatPage } from '@renderer/pages/History/ChatPage';

export const router = createMemoryRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, loader: () => redirect('/main') },
      {
        path: 'main',
        element: <HomePage />,
      },
      {
        path: 'modules',
        element: <ModulesPage />,
      },
      {
        // Статический маршрут раздела Web Search (домен `search`) — объявлен ДО
        // динамического `:moduleId`, чтобы не попасть в ModuleDetail с id="search".
        path: 'modules/search',
        element: <SearchDetailPage />,
      },
      {
        path: 'modules/:moduleId',
        element: <ModuleDetail />,
      },
      {
        path: 'avatars',
        element: <AvatarsPage />,
      },
      {
        path: 'character',
        element: <CharacterPage />,
        children: [
          { index: true, element: <CharacterMyAgentPage /> },
          { path: 'me', element: <CharacterMePage /> },
          { path: 'memory', element: <CharacterMemoryPage /> },
        ],
      },
      {
        path: 'scheduler',
        element: <SchedulerPage />,
      },
      {
        path: 'connectors',
        element: <ConnectorsPage />,
      },
      {
        path: 'skills',
        element: <SkillsLayout />,
        children: [
          {
            // Pathless-шелл табов-маршрутов (образец Character): Added/Explore —
            // отдельные страницы под общим Tabs.List; у редактора табов нет.
            element: <SkillsTabs />,
            children: [
              { index: true, element: <AddedPage /> },
              { path: 'explore', element: <ExplorePage /> },
            ],
          },
          // Статический `new` — ДО динамического `:skillId/edit` (как modules/search).
          { path: 'new', element: <SkillEditorPage /> },
          { path: ':skillId/edit', element: <SkillEditorPage /> },
        ],
      },
      {
        // Табы-маршруты раздела Settings (образец Character).
        path: 'settings',
        element: <SettingsPage />,
        children: [
          { index: true, element: <SettingsSecurityPage /> },
          { path: 'voice', element: <SettingsVoicePage /> },
          { path: 'appearance', element: <SettingsAppearancePage /> },
          { path: 'privacy', element: <SettingsPrivacyPage /> },
          { path: 'tools', element: <SettingsToolsPage /> },
          { path: 'api', element: <SettingsApiPage /> },
        ],
      },
      {
        path: 'history',
        element: <HistoryLayout />,
        children: [
          { index: true, element: <HistoryListPage /> },
          { path: ':chatId', element: <ChatPage /> },
        ],
      },
    ],
  },
]);
