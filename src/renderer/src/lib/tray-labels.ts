import i18n from '@renderer/i18n';

// Подписи меню трея на языке UI (локализация трея). Трей живёт в main,
// а i18n — в renderer, поэтому строки едут к нему как ещё одно поле состояния
// (`tray:reportState` → `labels`, см. AgentClient.reportTrayState): трей — зеркало
// состояния renderer'а, подписи — часть этого состояния. Ключи —
// `layout:tray.*` (типизированы по en), имя приложения — интерполяция `{{app}}`
// из `layout:appName`: бренд не переводится, а при ребрендинге меняется одной строкой.

// Тип выводим из API на window (единый источник — src/preload/api/tray.ts).
type TrayLabels = NonNullable<Parameters<typeof window.electronTray.reportState>[0]['labels']>;

/** Текущие подписи меню трея (по активному языку i18n). */
export function getTrayLabels(): TrayLabels {
  const app = i18n.t('layout:appName');
  return {
    show: i18n.t('layout:tray.show', { app }),
    openChat: i18n.t('layout:tray.openChat'),
    closeCompanion: i18n.t('layout:tray.closeCompanion'),
    standUp: i18n.t('layout:tray.standUp'),
    resizable: i18n.t('layout:tray.resizable'),
    resetSize: i18n.t('layout:tray.resetSize'),
    showCorners: i18n.t('layout:tray.showCorners'),
    clickThrough: i18n.t('layout:tray.clickThrough'),
    restartUpdate: i18n.t('layout:tray.restartUpdate'),
    mic: i18n.t('layout:tray.mic'),
    mute: i18n.t('layout:tray.mute'),
    ptt: i18n.t('layout:tray.ptt'),
    always: i18n.t('layout:tray.always'),
    about: i18n.t('layout:tray.about', { app }),
    aboutVersion: i18n.t('layout:tray.aboutVersion'),
    aboutWebsite: i18n.t('layout:tray.aboutWebsite'),
    aboutClose: i18n.t('layout:tray.aboutClose'),
    quit: i18n.t('layout:tray.quit'),
  };
}

/** Подписка на смену языка UI (для повторного репорта подписей); возвращает отписку. */
export function onTrayLabelsChanged(callback: () => void): () => void {
  i18n.on('languageChanged', callback);
  return () => i18n.off('languageChanged', callback);
}
