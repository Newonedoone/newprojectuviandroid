import { Menu, shell } from 'electron';
import { is } from '@electron-toolkit/utils';
// UI «Help → Documentation» открывает страницу на языке интерфейса.
// Язык читаем при нажатии, чтобы настройка действовала сразу.
import { docsFromAppUrl } from './links';
import { store } from './store';

// Меню приложения. Дефолтное меню Electron несло
// лишнее: File (один пункт Close Window), View (Reload/Force Reload/DevTools — в
// проде вредно: ⌘R сбрасывает renderer с агентом и микрофоном), Help со ссылкой на
// electronjs.org. Оставляем: app-меню (macOS: About/Hide/Quit ⌘Q), Edit (явный
// минимум Undo/Redo/Cut/Copy/Paste/Select All; на macOS ⌘C/⌘V/⌘A/⌘Z в текстовых
// полях работают ТОЛЬКО через акселераторы меню — снимать нельзя), Window
// (Close ⌘W скрывает окно в трей) и Help с пунктом Documentation.
// View с Reload и DevTools добавляется только при разработке.
//
// Подписи приходят из Home, как и для трея. Роли Electron
// системной локализации не имеют, словаря языков в main нет; подписи присылает
// renderer окна Home (`appMenu:setLabels`, ключи `layout:appMenu.*`) на старте и
// при смене языка, здесь — только английские дефолты-фолбэк на ~1 с до загрузки
// renderer'а. Заголовок самого app-меню на macOS всегда = имя бандла (система),
// подписью не меняется; View в dev остаётся английским (ролевой, не переводим).
//
// Windows/Linux: тот же шаблон без app-меню; бар спрятан (autoHideMenuBar) и
// всплывает по Alt — акселераторы (Ctrl+W и пр.) работают и из спрятанного.

/** Подписи меню приложения (зеркало AppMenuLabels в preload/api/app-menu.ts). */
export interface AppMenuLabels {
  about: string;
  services: string;
  hide: string;
  hideOthers: string;
  unhide: string;
  quit: string;
  edit: string;
  undo: string;
  redo: string;
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
  window: string;
  minimize: string;
  zoom: string;
  close: string;
  front: string;
  help: string;
  documentation: string;
}

/** Английские подписи по умолчанию (= en-локаль `layout:appMenu.*` в renderer). */
export const DEFAULT_APP_MENU_LABELS: AppMenuLabels = {
  about: 'About UVI',
  services: 'Services',
  hide: 'Hide UVI',
  hideOthers: 'Hide Others',
  unhide: 'Show All',
  quit: 'Quit UVI',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select All',
  window: 'Window',
  minimize: 'Minimize',
  zoom: 'Zoom',
  close: 'Close',
  front: 'Bring All to Front',
  help: 'Help',
  documentation: 'Documentation',
};

let labels: AppMenuLabels = DEFAULT_APP_MENU_LABELS;

/** Собрать и выставить меню приложения из текущих подписей. */
function rebuildMenu(): void {
  const isMac = process.platform === 'darwin';
  const l = labels;
  const template: Electron.MenuItemConstructorOptions[] = [
    // Состав = штатная роль appMenu, но с подписями (label у role-пунктов — штатный
    // override; submenu Services заполняет система).
    ...(isMac
      ? [
          {
            role: 'appMenu' as const,
            submenu: [
              { role: 'about' as const, label: l.about },
              { type: 'separator' as const },
              { role: 'services' as const, label: l.services },
              { type: 'separator' as const },
              { role: 'hide' as const, label: l.hide },
              { role: 'hideOthers' as const, label: l.hideOthers },
              { role: 'unhide' as const, label: l.unhide },
              { type: 'separator' as const },
              { role: 'quit' as const, label: l.quit },
            ],
          },
        ]
      : []),
    {
      // Явный минимум вместо роли editMenu: штатная
      // роль на macOS добавляет Paste and Match Style / Delete / Substitutions /
      // Speech — не нужны. «Автозаполнение / Диктовка / Эмодзи» внизу — подмесь
      // самой macOS в любое меню Edit, через шаблон не убираются (осознанно не
      // трогаем). Серые пункты без фокуса в поле, как у нативных приложений,
      // Electron не умеет (role-пункты всегда активны) — динамику enabled по
      // фокусу НЕ делаем: косметика ценой риска отключить ⌘V в инпуте.
      label: l.edit,
      submenu: [
        { role: 'undo', label: l.undo },
        { role: 'redo', label: l.redo },
        { type: 'separator' },
        { role: 'cut', label: l.cut },
        { role: 'copy', label: l.copy },
        { role: 'paste', label: l.paste },
        { role: 'selectAll', label: l.selectAll },
      ],
    },
    ...(is.dev ? [{ role: 'viewMenu' as const }] : []),
    {
      // role 'window' (а не 'windowMenu') — чтобы задать свой submenu с Close и при
      // этом сохранить macOS-семантику «меню окон» (система дописывает список окон).
      role: 'window',
      label: l.window,
      submenu: [
        { role: 'minimize', label: l.minimize },
        { role: 'zoom', label: l.zoom },
        { role: 'close', label: l.close },
        ...(isMac
          ? [{ type: 'separator' as const }, { role: 'front' as const, label: l.front }]
          : []),
      ],
    },
    {
      role: 'help',
      label: l.help,
      submenu: [
        {
          label: l.documentation,
          click: () => void shell.openExternal(docsFromAppUrl(store.get('uiLanguage'))),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Выставить меню приложения. Зовётся один раз из app.whenReady, до createWindow. */
export function initAppMenu(): void {
  rebuildMenu();
}

/** Применить подписи на языке UI (репорт renderer'а окна Home) и пересобрать меню. */
export function setAppMenuLabels(next: AppMenuLabels): void {
  labels = next;
  rebuildMenu();
}
