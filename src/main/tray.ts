import { app, Menu, Tray, nativeImage } from 'electron';
import { readFileSync } from 'fs';
import { getMainWindow, showMainWindow } from './window';
import { openChatWindow } from './ipc/chat-window';
import { DEFAULT_MIC_MODE, DEFAULT_MUTED, type VoiceMode } from './store';
import { showLinuxAboutDialog } from './about';
import trayTemplateIcon from '../../resources/trayTemplate.png?asset';
import trayTemplateIcon2x from '../../resources/trayTemplate@2x.png?asset';
import trayWinIcon from '../../resources/tray-win.ico?asset';
import appIcon from '../../resources/icon.png?asset';

// Трей приложения: иконка в macOS menu bar / Windows system tray с меню
// управления голосовым вводом. Источник состояния (микрофон вкл/выкл + режим
// PTT/ALWAYS) — renderer окна Home (AgentClient/VAD, физически непереносим в main);
// трей — ещё одна «поверхность» этого состояния: renderer репортит изменения через
// tray:reportState (ipc/tray.ts → updateTrayVoiceState), клики меню летят обратно
// командами tray:command. Подписи пунктов (локализация трея) — ТОЖЕ
// состояние из renderer: он владеет i18n и присылает переведённые строки тем же
// репортом (`labels`), а здесь лежат только английские дефолты-фолбэк — на них
// меню живёт ~секунду после старта, пока renderer Home не загрузился и не
// отрепортил. Словаря языков в main нет намеренно (i18n-правило «строки из main
// не переводятся» — трей не исключение: его строки переехали во владение
// renderer'а). Иконки трея лежат в resources/.
//
// Контекстное меню компаньона расширяет buildTrayMenuTemplate пунктом
// UI «Close companion» и настройками размера и уголков. Сквозные клики
// переключаются и в трее, чтобы вернуть управление прозрачному окну.

/** Команда меню трея окну Home (зеркало TrayCommand в preload/api/tray.ts). */
type TrayCommand =
  | { type: 'toggleMic' }
  | { type: 'toggleMute' }
  | { type: 'setMode'; mode: VoiceMode };

/** Подписи пунктов меню (зеркало TrayLabels в preload/api/tray.ts). */
export interface TrayLabels {
  show: string;
  openChat: string;
  /** Только в контекстном меню окна-компаньона (в трее пункта нет). */
  closeCompanion: string;
  standUp: string;
  /** Три пункта окна-компаньона (ресайз, сброс размера, уголки) — тоже только в его меню. */
  resizable: string;
  resetSize: string;
  showCorners: string;
  /** Сквозные клики компаньона — в трее и в меню окна-компаньона. */
  clickThrough: string;
  restartUpdate: string;
  mic: string;
  mute: string;
  ptt: string;
  always: string;
  about: string;
  /** Подписи диалога About на Linux (about.ts): слово перед версией и кнопки. */
  aboutVersion: string;
  aboutWebsite: string;
  aboutClose: string;
  quit: string;
}

/** Состояние голосового ввода для галочек меню (зеркало TrayVoiceState в preload). */
export interface TrayVoiceState {
  micOn: boolean;
  micMode: VoiceMode;
  /** Глобальный Mute озвучки: true — агент отвечает только текстом. */
  muted: boolean;
  /** Переведённые подписи меню (язык UI renderer'а); нет — английские дефолты. */
  labels?: TrayLabels;
}

/** Английские подписи по умолчанию (= en-локаль `layout:tray.*` в renderer). */
export const DEFAULT_TRAY_LABELS: TrayLabels = {
  show: 'Show UVI',
  openChat: 'Open Chat',
  closeCompanion: 'Close companion',
  standUp: 'Stand up',
  resizable: 'Resizable window',
  resetSize: 'Reset size',
  showCorners: 'Show window corners',
  clickThrough: 'Companion click-through',
  restartUpdate: 'Restart to apply update',
  mic: 'Microphone',
  mute: 'Mute voice',
  ptt: 'Push to talk',
  always: 'Always listening',
  about: 'About UVI',
  aboutVersion: 'Version',
  aboutWebsite: 'Website',
  aboutClose: 'Close',
  // Без имени приложения (ru «Выйти»).
  quit: 'Quit',
};

let tray: Tray | null = null;
let state: TrayVoiceState = { micOn: false, micMode: DEFAULT_MIC_MODE, muted: DEFAULT_MUTED };
let labels: TrayLabels = DEFAULT_TRAY_LABELS;

// Автообновление: пункт «Restart to apply update» появляется,
// когда обновление скачано. Обработчик клика инжектится сеттером из updater.ts
// (паттерн setUserProfileRefresher) — прямой импорт дал бы цикл tray↔updater.
let updateReady = false;
let installUpdateHandler: (() => void) | null = null;

/** Показать/спрятать пункт установки обновления (зовёт updater.ts). */
export function setTrayUpdateReady(ready: boolean): void {
  if (updateReady === ready) return;
  updateReady = ready;
  rebuildMenu();
}

/** Инжект обработчика «установить сейчас» (зовёт updater.ts при инициализации). */
export function setTrayInstallUpdateHandler(handler: () => void): void {
  installUpdateHandler = handler;
}

// Сквозные клики окна-компаньона: настройка живёт в ipc/companion.ts,
// а он сам берёт отсюда шаблон меню — прямой импорт дал бы цикл tray↔companion.
// Поэтому чтение и переключение инжектятся тем же приёмом, что установка обновления.
// Значение читается на каждую сборку меню, а не кэшируется: настройка профильная,
// после смены профиля меню перестраивается (refreshTrayMenu) уже с новым значением.
export interface TrayClickThroughControl {
  isEnabled: () => boolean;
  toggle: () => void;
}

let clickThroughControl: TrayClickThroughControl | null = null;

/** Инжект чтения/переключения сквозных кликов (зовёт ipc/companion.ts при регистрации). */
export function setTrayClickThroughControl(control: TrayClickThroughControl): void {
  clickThroughControl = control;
  rebuildMenu();
}

// Иконка по платформам: macOS — template-образ (монохром + альфа, система сама
// перекрашивает под светлую/тёмную строку меню; retina — явная @2x-репрезентация,
// авто-подбор по имени файла ломается на хешированных именах ?asset); Windows —
// .ico с иконкой приложения (фиолетовая подложка несёт свой контраст — читается на
// обоих тонах таскбара, форма не меняется от темы); Linux — уменьшенная иконка
// приложения (панели разнородны, монохром не угадать).
function buildIcon(): Electron.NativeImage {
  if (process.platform === 'darwin') {
    const icon = nativeImage.createFromPath(trayTemplateIcon);
    icon.addRepresentation({ scaleFactor: 2, buffer: readFileSync(trayTemplateIcon2x) });
    icon.setTemplateImage(true);
    return icon;
  }
  if (process.platform === 'win32') return nativeImage.createFromPath(trayWinIcon);
  return nativeImage.createFromPath(appIcon).resize({ width: 24, height: 24 });
}

function sendCommand(command: TrayCommand): void {
  getMainWindow()?.webContents.send('tray:command', command);
}

/** Пункты, которые есть только в контекстном меню окна-компаньона. */
export interface CompanionMenuOptions {
  /** Закрыть окно-компаньон (= кнопка Stop Companion на Home). */
  onCloseCompanion: () => void;
  onStandUp?: () => void;
  /** Ресайз окна мышью: галочка и её переключение. */
  resizable: boolean;
  onToggleResizable: () => void;
  /** Вернуть размер кадра с Home; false — масштаб уже 1, пункт серый. */
  canResetSize: boolean;
  onResetSize: () => void;
  /** Уголки по углам окна: галочка и её переключение. */
  showCorners: boolean;
  onToggleShowCorners: () => void;
}

/**
 * Шаблон меню: трей зовёт без аргументов, контекстное меню окна-компаньона — с
 * `companion` (добавляются «Close companion» и настройки окна). Галочки и подписи —
 * из текущего состояния модуля, клики уходят окну Home командами tray:command,
 * поэтому обе поверхности ведут себя одинаково.
 */
export function buildTrayMenuTemplate(
  companion?: CompanionMenuOptions,
): Electron.MenuItemConstructorOptions[] {
  const updateItems: Electron.MenuItemConstructorOptions[] = updateReady
    ? [
        { label: labels.restartUpdate, click: () => installUpdateHandler?.() },
        { type: 'separator' },
      ]
    : [];
  // Сквозные клики — галочка в обоих меню. В трее она видна всегда (открыт компаньон
  // или нет — настройка применится при следующем запуске): при включённых сквозных
  // кликах правый клик до окна не доходит, и выключить их быстро можно только из
  // трея. В меню компаньона галочка по той же причине всегда снята — там пункт
  // только включает их.
  const clickThroughItems: Electron.MenuItemConstructorOptions[] = clickThroughControl
    ? [
        {
          label: labels.clickThrough,
          type: 'checkbox',
          checked: clickThroughControl.isEnabled(),
          click: () => clickThroughControl?.toggle(),
        },
      ]
    : [];
  // Остальные настройки окна-компаньона живут только в его меню, в трее их нет:
  // переключать их имеет смысл, лишь когда мышь дотягивается до окна, а тогда
  // доступен и правый клик (при click-through не работает ни ресайз, ни это меню).
  const companionItems: Electron.MenuItemConstructorOptions[] = companion
    ? [
        { label: labels.closeCompanion, click: () => companion.onCloseCompanion() },
        ...(companion.onStandUp ? [{ label: labels.standUp, click: companion.onStandUp }] : []),
        { type: 'separator' },
        {
          label: labels.resizable,
          type: 'checkbox',
          checked: companion.resizable,
          click: () => companion.onToggleResizable(),
        },
        {
          label: labels.resetSize,
          enabled: companion.canResetSize,
          click: () => companion.onResetSize(),
        },
        {
          label: labels.showCorners,
          type: 'checkbox',
          checked: companion.showCorners,
          click: () => companion.onToggleShowCorners(),
        },
        ...clickThroughItems,
      ]
    : [];
  return [
    { label: labels.show, click: () => showMainWindow() },
    // Окно текстового чата: открытие — main-side операция,
    // renderer-маршрут (tray:command) не нужен. Сценарий «агент в трее»: Home
    // спрятан, пользователь переписывается через лёгкое окно чата.
    { label: labels.openChat, click: () => openChatWindow() },
    // В трее сквозные клики — сразу за окнами; в меню компаньона они в блоке его
    // настроек (companionItems).
    ...(companion ? companionItems : clickThroughItems),
    { type: 'separator' },
    ...updateItems,
    {
      label: labels.mic,
      type: 'checkbox',
      checked: state.micOn,
      click: () => sendCommand({ type: 'toggleMic' }),
    },
    // Глобальный Mute озвучки: галочка = агент отвечает только текстом.
    {
      label: labels.mute,
      type: 'checkbox',
      checked: state.muted,
      click: () => sendCommand({ type: 'toggleMute' }),
    },
    { type: 'separator' },
    {
      label: labels.ptt,
      type: 'radio',
      checked: state.micMode === 'ptt',
      click: () => sendCommand({ type: 'setMode', mode: 'ptt' }),
    },
    {
      label: labels.always,
      type: 'radio',
      checked: state.micMode === 'always',
      click: () => sendCommand({ type: 'setMode', mode: 'always' }),
    },
    { type: 'separator' },
    // About: macOS — системная панель (та же, что в app-меню), Windows —
    // message box Electron с именем/версией/иконкой (оба через role 'about'). На Linux
    // штатный GTK-диалог показывает мёртвые кнопки Credits/License — там свой диалог
    // (about.ts). На Windows и Linux app-меню без About — трей и меню
    // компаньона единственные точки, где About вообще можно найти.
    process.platform === 'linux'
      ? {
          label: labels.about,
          click: () =>
            showLinuxAboutDialog({
              title: labels.about,
              version: labels.aboutVersion,
              website: labels.aboutWebsite,
              close: labels.aboutClose,
            }),
        }
      : { role: 'about', label: labels.about },
    { label: labels.quit, click: () => app.quit() },
  ];
}

// Меню трея перестраивается целиком на каждое изменение состояния (дёшево; живой
// setContextMenu — единственный надёжный способ обновить галочки на всех ОС).
// Контекстное меню компаньона собирается заново на каждый показ — ему перестройка
// по изменениям не нужна.
function rebuildMenu(): void {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate()));
}

/** Перестроить меню трея — после изменения состояния, которым владеет не трей. */
export function refreshTrayMenu(): void {
  rebuildMenu();
}

/** Создать иконку трея (зовётся один раз из app.whenReady, после createWindow). */
export function initTray(): void {
  if (tray) return;
  tray = new Tray(buildIcon());
  tray.setToolTip('UVI');
  // Windows/Linux-конвенция: левый клик показывает окно (меню — по правому клику).
  // На macOS при выставленном контекстном меню клик открывает меню сам, событие
  // 'click' не приходит — хендлер вешаем только вне darwin для ясности.
  if (process.platform !== 'darwin') tray.on('click', () => showMainWindow());
  rebuildMenu();
}

/**
 * Обновить состояние голосового ввода (репорт renderer'а) и перестроить меню.
 * Подписи в патче замещают текущие целиком (renderer всегда шлёт полный набор);
 * без них прежние подписи остаются — репорт без `labels` не откатывает язык.
 */
export function updateTrayVoiceState(patch: Partial<TrayVoiceState>): void {
  const { labels: nextLabels, ...voice } = patch;
  state = { ...state, ...voice };
  if (nextLabels) labels = nextLabels;
  rebuildMenu();
}
