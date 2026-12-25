import { app, dialog, nativeImage, shell } from 'electron';
import { join } from 'node:path';
import { SITE_URL } from './links';
import { getBundledResourcesDir } from './paths';

// Окно About (пункт трея «About UVI», он же в контекстном меню компаньона; на macOS
// ещё app-меню). Платформы показывают его по-разному:
//
// - macOS — role 'about', системная панель из Info.plist (имя/версия/копирайт бандла).
//   Не трогаем: нативная панель полнее, переопределение полей её бы обеднило.
// - Windows — role 'about', Electron собирает поля setAboutPanelOptions в одно
//   сообщение и показывает message box (browser_win.cc). Имя/версию/копирайт/иконку
//   выставляет initAboutPanel ниже.
//  - Linux использует showLinuxAboutDialog. Штатный диалог Electron после заполнения
//   полей зовёт gtk_widget_show_all — и тот проявляет кнопки «Credits» и «License»,
//   которые GTK держит скрытыми, пока им нечего показывать. Кнопки видны, но их
//   страницы пустые — клик ничего не делает. Лицензию на Linux через
//   setAboutPanelOptions не передать вовсе, поэтому вместо GtkAboutDialog —
//   GTK-сообщение (dialog.showMessageBox): по сути то же, что Electron делает на
//   Windows, плюс кнопка сайта. Подписи кнопок GTK за нас уже не переводит — они едут
//   из renderer вместе с подписями трея (layout:tray.about*).
//
// Иконка — НАСТОЯЩИЙ файл на диске, не ?asset-импорт (как у окна в window.ts): тот
// резолвится внутрь app.asar, а GTK и Windows читают иконку нативно, мимо asar-шима
// Electron — на Linux 1.0.2 штатный диалог показывал «перечёркнутую» иконку. В проде
// файл кладёт extraResources (electron-builder.yml → process.resourcesPath/icon.png,
// 256px-срез логотипа), в деве — <root>/resources/icon.png.

function getAboutIconPath(): string {
  return join(getBundledResourcesDir(), 'icon.png');
}

// Копирайт — как у нативной панели macOS (там «Copyright © <год> Uvi» из author
// через electron-builder); год — текущий, на момент показа.
function getCopyright(): string {
  return `Copyright © ${new Date().getFullYear()} ${app.name}`;
}

/** Поля панели About для Windows (зовётся при старте, из index.ts). */
export function initAboutPanel(): void {
  if (process.platform !== 'win32') return;
  app.setAboutPanelOptions({
    applicationName: app.name,
    applicationVersion: app.getVersion(),
    copyright: getCopyright(),
    iconPath: getAboutIconPath(),
  });
}

/** Подписи диалога About на Linux (из подписей трея, язык UI). */
export interface AboutDialogLabels {
  /** Заголовок окна — та же строка, что у пункта меню («About UVI»). */
  title: string;
  /** Слово перед номером версии; номер подставляет main. */
  version: string;
  website: string;
  close: string;
}

/** Диалог About на Linux вместо role 'about' (см. комментарий в начале файла). */
export function showLinuxAboutDialog(labels: AboutDialogLabels): void {
  void dialog
    .showMessageBox({
      // 'none' — без стандартной картинки типа сообщения, её место занимает иконка.
      type: 'none',
      icon: nativeImage.createFromPath(getAboutIconPath()),
      title: labels.title,
      message: app.name,
      detail: `${labels.version} ${app.getVersion()}\n${getCopyright()}`,
      buttons: [labels.website, labels.close],
      defaultId: 1,
      cancelId: 1,
    })
    .then(({ response }) => {
      if (response === 0) void shell.openExternal(SITE_URL);
    });
}
