import { app, autoUpdater as nativeAutoUpdater } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  autoUpdater,
  AppImageUpdater,
  DebUpdater,
  PacmanUpdater,
  RpmUpdater,
  type AppUpdater,
  type UpdateInfo,
} from 'electron-updater';
import { getMainWindow, markQuitting, unmarkQuitting } from './window';
import { setTrayInstallUpdateHandler, setTrayUpdateReady } from './tray';

// При старте и раз в CHECK_INTERVAL_MS проверяем фид платформы из app-update.yml.
// Обновление загружается в фоне. Установку запускает только пользователь
// через «Restart» в Home, трее или контекстном меню компаньона.
// На macOS Squirrel.Mac проверяет Team ID подписи. При смене команды оставляем
// старый фид на переходном релизе (см. migration.ts).

export type UpdatesStatus =
  | 'idle' // обновлений нет (или ещё не проверяли)
  | 'checking'
  | 'available' // найдено на фиде, скачивание вот-вот начнётся
  | 'downloading'
  | 'downloaded' // скачано, ждём команды «Restart»
  | 'installing' // нажали «Restart», установщик готовит перезапуск
  | 'error';

export interface UpdatesState {
  status: UpdatesStatus;
  /** Версия обновления, включая подготовку перезапуска. */
  version: string | null;
}

/** Первую проверку откладываем — не толкаться в старте с загрузкой модели/MCP. */
const FIRST_CHECK_DELAY_MS = 15_000;
/** Периодическая перепроверка: приложение живёт в трее долго, «только на старте» мало. */
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let state: UpdatesState = { status: 'idle', version: null };
let started = false;
/** Активный апдейтер: singleton electron-updater на mac/win, свой инстанс на Linux (resolveUpdater). */
let updater: AppUpdater | null = null;

export function getUpdatesState(): UpdatesState {
  return state;
}

function setState(next: UpdatesState): void {
  state = next;
  getMainWindow()?.webContents.send('updates:changed', state);
  setTrayUpdateReady(state.status === 'downloaded');
}

// Фоновая проверка может принести более свежую версию, но не должна скрывать
// готовое обновление или прерывать уже начатую установку.
function setCheckState(next: UpdatesState): void {
  if (state.status === 'installing') return;
  if (state.status === 'downloaded' && next.status !== 'downloaded') return;
  setState(next);
}

function onInstallFailed(): void {
  if (state.status !== 'installing') return;
  // При отмене pkexec на Linux следующий «✕» должен снова скрывать окно в трей.
  if (process.platform !== 'darwin') unmarkQuitting();
  setState({ status: 'downloaded', version: state.version });
  console.warn('[updater] install did not start; staying alive');
}

/** Установка скачанного обновления по явной команде пользователя. */
export function installUpdateNow(): void {
  if (state.status !== 'downloaded' || !updater) return;
  setState({ status: 'installing', version: state.version });
  if (process.platform !== 'darwin') markQuitting();
  try {
    updater.quitAndInstall(false, true);
  } catch (error) {
    onInstallFailed();
    console.error('[updater] install failed:', error);
  }
}

// Steam обновляет приложения сам. Для этого канала отключаем electron-updater.
// Значение приходит через extraMetadata при сборке (electron-builder дописывает
// поле в package.json внутри asar), поэтому читаем упакованный package.json в
// рантайме, а не статическим импортом (тот заинлайнил бы значение до сборки).
function readDistChannel(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as {
      distChannel?: string;
    };
    return pkg.distChannel ?? 'direct';
  } catch {
    return 'direct';
  }
}

/**
 * Упаковка Linux-сборки — от неё зависит механизм установки.
 * Определение зеркалит electron-updater (main.js → doLoadAutoUpdater): AppImage выдаёт
 * себя переменной окружения APPIMAGE, fpm-пакеты (deb/rpm/pacman) — файлом
 * `package-type` в resources (его кладёт electron-builder рядом с app-update.yml).
 * Без обоих признаков electron-updater всё равно берёт AppImageUpdater и падает на
 * каждой проверке с «APPIMAGE env is not defined» — такие сборки (snap, распакованная
 * папка linux-unpacked) глушим сами.
 */
type LinuxPackaging = 'appimage' | 'deb' | 'rpm' | 'pacman' | 'snap' | 'unknown';

function detectLinuxPackaging(): LinuxPackaging {
  if (process.env.APPIMAGE) return 'appimage';
  try {
    const file = join(process.resourcesPath, 'package-type');
    if (existsSync(file)) {
      const type = readFileSync(file, 'utf8').trim();
      if (type === 'deb' || type === 'rpm' || type === 'pacman') return type;
    }
  } catch {
    // нечитаемый файл — упаковка неизвестна, апдейтер молчит
  }
  if (process.env.SNAP) return 'snap';
  return 'unknown';
}

/**
 * На macOS и Windows используем общий autoUpdater. На Linux сначала проверяем
 * APPIMAGE, затем файл package-type. Упаковщик параллельно собирает deb и AppImage
 * из одного linux-unpacked, поэтому маркер deb может попасть в AppImage. Штатная
 * фабрика проверяет маркер первым и в таком случае ошибочно выберет DebUpdater.
 * Для неподдерживаемой упаковки возвращаем null и пропускаем обновление.
 */
function resolveUpdater(): AppUpdater | null {
  if (process.platform !== 'linux' || !app.isPackaged) return autoUpdater;

  const packaging = detectLinuxPackaging();
  console.log(`[updater] linux packaging: ${packaging}`);
  switch (packaging) {
    case 'appimage':
      return new AppImageUpdater();
    case 'deb':
      return new DebUpdater();
    case 'rpm':
      return new RpmUpdater();
    case 'pacman':
      return new PacmanUpdater();
    default:
      console.log(`[updater] disabled: unsupported Linux packaging (${packaging})`);
      return null;
  }
}

/** Инициализация автообновления (зовётся один раз из app.whenReady, после initTray). */
export function initUpdater(): void {
  if (started) return;
  started = true;

  if (readDistChannel() !== 'direct') {
    console.log('[updater] disabled: non-direct distribution channel');
    return;
  }

  // Без адреса упаковщик не создаёт app-update.yml. В dev адрес задан только
  // при явном UVI_UPDATER_DEV=1. В обоих случаях выходим до запуска таймеров.
  const devFeed = app.isPackaged ? null : __UVI_DEV_UPDATE_FEED__;
  if (!devFeed && (!app.isPackaged || !existsSync(join(process.resourcesPath, 'app-update.yml')))) {
    console.log('[updater] disabled: no update feed configured');
    return;
  }
  const u = resolveUpdater();
  if (!u) return;
  updater = u;
  if (devFeed) {
    u.forceDevUpdateConfig = true;
    u.setFeedURL(devFeed);
  }

  // console.* уходит в файл-лог workspace/logs/ — история проверок
  // и ошибок скачивания доступна в проде без DevTools.
  u.logger = console;
  u.autoDownload = true;
  u.autoInstallOnAppQuit = false;

  if (process.platform === 'darwin') {
    // После «Restart» Squirrel.Mac асинхронно готовит уже скачанный ZIP.
    // Только перед закрытием окон отключаем скрытие Home в трей. Ошибки
    // фоновой проверки фида не должны прерывать подготовку установки.
    nativeAutoUpdater.on('before-quit-for-update', markQuitting);
    nativeAutoUpdater.on('error', onInstallFailed);
    nativeAutoUpdater.on('update-not-available', onInstallFailed);
  } else {
    u.on('error', onInstallFailed);
  }

  u.on('checking-for-update', () => setCheckState({ status: 'checking', version: null }));
  u.on('update-available', (info: UpdateInfo) =>
    setCheckState({ status: 'available', version: info.version }),
  );
  u.on('update-not-available', () => setCheckState({ status: 'idle', version: null }));
  u.on('download-progress', () => {
    if (state.status !== 'downloading') {
      setCheckState({ status: 'downloading', version: state.version });
    }
  });
  u.on('update-downloaded', (info: UpdateInfo) =>
    setCheckState({ status: 'downloaded', version: info.version }),
  );
  u.on('error', (error) => {
    // Оффлайн/недоступный фид — штатная ситуация (ноут без сети), не крашим и не
    // шумим стектрейсом; следующая периодическая проверка попробует снова.
    console.error('[updater] error:', error instanceof Error ? error.message : error);
    setCheckState({ status: 'error', version: null });
  });

  setTrayInstallUpdateHandler(installUpdateNow);

  const check = (): void => {
    if (state.status === 'installing') return;
    void u.checkForUpdates().catch((e: unknown) => {
      console.error('[updater] check failed:', e instanceof Error ? e.message : e);
    });
  };
  setTimeout(check, FIRST_CHECK_DELAY_MS);
  setInterval(check, CHECK_INTERVAL_MS);
}
