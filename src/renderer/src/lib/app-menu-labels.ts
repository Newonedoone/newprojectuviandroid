import i18n from '@renderer/i18n';

// Подписи меню приложения на языке UI (локализация меню) — та же схема,
// что у трея (lib/tray-labels.ts): меню живёт в main, i18n — в renderer, поэтому
// строки едут в main как состояние (`appMenu:setLabels`). Шлёт только окно Home
// (main.tsx) — оно живёт весь срок приложения; на старте сразу после
// initUiLanguage (язык уже резолвлен) и при каждой смене языка. Ключи —
// `layout:appMenu.*`, имя приложения — интерполяция `{{app}}` из `layout:appName`.

// Тип выводим из API на window (единый источник — src/preload/api/app-menu.ts).
type AppMenuLabels = Parameters<typeof window.electronAppMenu.setLabels>[0];

function getAppMenuLabels(): AppMenuLabels {
  const app = i18n.t('layout:appName');
  return {
    about: i18n.t('layout:appMenu.about', { app }),
    services: i18n.t('layout:appMenu.services'),
    hide: i18n.t('layout:appMenu.hide', { app }),
    hideOthers: i18n.t('layout:appMenu.hideOthers'),
    unhide: i18n.t('layout:appMenu.unhide'),
    quit: i18n.t('layout:appMenu.quit', { app }),
    edit: i18n.t('layout:appMenu.edit'),
    undo: i18n.t('layout:appMenu.undo'),
    redo: i18n.t('layout:appMenu.redo'),
    cut: i18n.t('layout:appMenu.cut'),
    copy: i18n.t('layout:appMenu.copy'),
    paste: i18n.t('layout:appMenu.paste'),
    selectAll: i18n.t('layout:appMenu.selectAll'),
    window: i18n.t('layout:appMenu.window'),
    minimize: i18n.t('layout:appMenu.minimize'),
    zoom: i18n.t('layout:appMenu.zoom'),
    close: i18n.t('layout:appMenu.close'),
    front: i18n.t('layout:appMenu.front'),
    help: i18n.t('layout:appMenu.help'),
    documentation: i18n.t('layout:appMenu.documentation'),
  };
}

/** Отправить подписи сейчас и при каждой смене языка. Окно Home, один раз на старте. */
export function initAppMenuLabels(): void {
  const push = (): void => window.electronAppMenu.setLabels(getAppMenuLabels());
  i18n.on('languageChanged', push);
  push();
}
