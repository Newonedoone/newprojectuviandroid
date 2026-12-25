import { app } from 'electron';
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
// Обновление загружается в фоне и устанавливается по кнопке UI «Restart» или при
// выходе из программы. Скрытие окна в трей оставляет приложение запущенным.
// На macOS Squirrel.Mac проверяет Team ID подписи. При смене команды оставляем
// старый фид на переходном релизе (см. migration.ts). На Linux режим установки
// определяется форматом пакета в resolveUpdater.

export type UpdatesStatus =
  | 'idle' // обновлений нет (или ещё не проверяли)
  | 'checking'
  | 'available' // найдено на фиде, скачивание вот-вот начнётся
  | 'downloading'
  | 'downloaded' // скачано и «на взводе» — ставится при выходе или по Restart
  | 'error';

export interface UpdatesState {
  status: UpdatesStatus;
  /** Версия обновления (для downloaded/available); null, пока не известна. */
  version: string | null;
}

/** Первую проверку откладываем — не толкаться в старте с загрузкой модели/MCP. */
const FIRST_CHECK_DELAY_MS = 15_000;
/** Периодическая перепроверка: приложение живёт в трее долго, «только на старте» мало. */
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let state: UpdatesState = { status: 'idle', version: null };
let started = false;
/** Идёт синхронный вызов quitAndInstall — см. installUpdateNow. */
let installing = false;
/** Активный апдейтер: singleton electron-updater на mac/win, свой инстанс на Linux (resolveUpdater). */
let updater: AppUpdater | null = null;

export function getUpdatesState(): UpdatesState {
  return state;
}

function setState(next: UpdatesState): void {
  // «downloaded» — терминальное до перезапуска: периодическая перепроверка того же
  // фида не должна прятать кнопку Restart (update-not-available/транзиентная ошибка
  // сети её бы сбрасывали). Новый update-downloaded (вышла ещё более свежая версия)
  // проходит — состояние остаётся downloaded с новой версией.
  if (state.status === 'downloaded' && next.status !== 'downloaded') return;
  state = next;
  getMainWindow()?.webContents.send('updates:changed', state);
  setTrayUpdateReady(state.status === 'downloaded');
}

/** Немедленная установка скачанного обновления (кнопка Restart / пункт трея). */
export function installUpdateNow(): void {
  if (state.status !== 'downloaded' || !updater) return;
  // hide-to-tray: без markQuitting перехват close окна Home спрятал бы
  // окно вместо закрытия и quitAndInstall завис бы на живом окне.
  markQuitting();
  // Установка может отказать СИНХРОННО, не доходя до выхода: на Linux deb это Cancel в
  // диалоге пароля pkexec — electron-updater эмитит `error` прямо изнутри
  // quitAndInstall и приложение продолжает жить. Флаг выхода тогда снимается в
  // обработчике `error` (иначе следующий «✕» закрыл бы окно вместо hide-to-tray).
  installing = true;
  try {
    updater.quitAndInstall(false, true);
  } finally {
    installing = false;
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
function resolveUpdater(): { updater: AppUpdater; installOnQuit: boolean } | null {
  if (process.platform !== 'linux' || !app.isPackaged) {
    return { updater: autoUpdater, installOnQuit: true };
  }
  // AppImage — полноценно, как mac/win. deb (и rpm/pacman, если вдруг) —
  // проверка/скачивание/плашка работают, но установка ТОЛЬКО по клику «Restart»:
  // пакет ставится через pkexec, системный запрос пароля уместен по клику, а не
  // внезапно при выходе/выключении. snap и всё без APPIMAGE/package-type — молчим
  // (Snap Store обновляет сам; распакованная папка — не установка).
  const packaging = detectLinuxPackaging();
  let resolved: { updater: AppUpdater; installOnQuit: boolean };
  switch (packaging) {
    case 'appimage':
      resolved = { updater: new AppImageUpdater(), installOnQuit: true };
      break;
    case 'deb':
      resolved = { updater: new DebUpdater(), installOnQuit: false };
      break;
    case 'rpm':
      resolved = { updater: new RpmUpdater(), installOnQuit: false };
      break;
    case 'pacman':
      resolved = { updater: new PacmanUpdater(), installOnQuit: false };
      break;
    default:
      console.log(`[updater] disabled: unsupported Linux packaging (${packaging})`);
      return null;
  }
  console.log(
    `[updater] linux packaging: ${packaging}; install on quit: ${resolved.installOnQuit}`,
  );
  return resolved;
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
  // Linux: свой апдейтер живёт там, где
  // доставка НАША; класс и режим установки — resolveUpdater.
  const resolved = resolveUpdater();
  if (!resolved) return;
  const u = resolved.updater;
  updater = u;
  if (devFeed) {
    u.forceDevUpdateConfig = true;
    u.setFeedURL(devFeed);
  }

  // console.* уходит в файл-лог workspace/logs/ — история проверок
  // и ошибок скачивания доступна в проде без DevTools.
  u.logger = console;
  u.autoDownload = true;
  u.autoInstallOnAppQuit = resolved.installOnQuit;

  u.on('checking-for-update', () => setState({ status: 'checking', version: null }));
  u.on('update-available', (info: UpdateInfo) =>
    setState({ status: 'available', version: info.version }),
  );
  u.on('update-not-available', () => setState({ status: 'idle', version: null }));
  u.on('download-progress', () => {
    if (state.status !== 'downloading') setState({ status: 'downloading', version: state.version });
  });
  u.on('update-downloaded', (info: UpdateInfo) =>
    setState({ status: 'downloaded', version: info.version }),
  );
  u.on('error', (error) => {
    // Оффлайн/недоступный фид — штатная ситуация (ноут без сети), не крашим и не
    // шумим стектрейсом; следующая периодическая проверка попробует снова.
    console.error('[updater] error:', error instanceof Error ? error.message : error);
    if (installing) {
      // Установка отказала, не дойдя до выхода (Linux deb: Cancel в pkexec) —
      // приложение живёт дальше, снимаем флаг выхода. Статус остаётся downloaded
      // (setState его не сбрасывает), плашка/пункт трея на месте.
      console.warn('[updater] install did not start; staying alive, quit flag reset');
      unmarkQuitting();
    }
    setState({ status: 'error', version: null });
  });

  setTrayInstallUpdateHandler(installUpdateNow);

  const check = (): void => {
    void u.checkForUpdates().catch((e: unknown) => {
      console.error('[updater] check failed:', e instanceof Error ? e.message : e);
    });
  };
  setTimeout(check, FIRST_CHECK_DELAY_MS);
  setInterval(check, CHECK_INTERVAL_MS);
}
