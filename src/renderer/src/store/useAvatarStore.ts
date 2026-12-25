import { readLipWeights } from '@renderer/lib/lipsync';
import { createBodyLayer } from '@renderer/lib/openani';
import { create } from 'zustand';
import { createAvatarEngine, type AvatarEngine } from '@renderer/lib/avatar-engine';
import { audioBusProvider } from '@renderer/lib/audio-bus';
import { loadAvatarById } from '@renderer/lib/avatar-model';
import { registerAnimationTarget } from '@renderer/lib/animation-client';
import { isConversationBusy } from './useAssistantStore';
import { getAnimationSettings, HAS_ANIMATION_SETTINGS } from './useAvatarAnimationStore';

// Движок аватара — модульный синглтон (как System 2): создаётся при первом
// заходе на Home и живёт вне React, переживая навигацию между страницами —
// модель не перезагружается при каждом возвращении (нет повторного лоадера).
// Канвас живёт в постоянном хост-элементе, который переезжает между
// экземплярами страницы; на размонтировании рендер-цикл ставится на паузу
// (setPaused), чтобы скрытый канвас не жёг CPU/GPU.

/** Загрузочное состояние модели — для оверлеев UI на Home. */
interface AvatarViewState {
  surface: 'absent' | 'paused' | 'mounted';
  loading: boolean;
  /** Процент 0..100 или null, если размер неизвестен. */
  progress: number | null;
  error: string | null;
}

export const useAvatarStore = create<AvatarViewState>(() => ({
  surface: 'absent',
  loading: true,
  progress: null,
  error: null,
}));

// Постоянный хост канваса: движок монтируется в него один раз; appendChild
// при следующем mount просто переносит узел в новый контейнер.
const host = document.createElement('div');
host.style.width = '100%';
host.style.height = '100%';

let engine: AvatarEngine | null = null;
// id аватара, реально загруженного сейчас в движок (null — ещё не грузили). По
// нему mountAvatar понимает, сменился ли выбор, пока Home был скрыт.
let loadedAvatarId: string | null = null;
// id аватара, который грузится прямо сейчас (null — загрузка не идёт). Guard от
// двойной загрузки при повторном mount в dev StrictMode.
let currentLoad: { id: string } | null = null;
let selectionRequest = 0;
// Открыт ли сейчас Home (движок смонтирован и виден). Перезагрузку модели делаем
// ТОЛЬКО когда Home виден — иначе грузим на поставленном на паузу/скрытом движке,
// и при возврате на Home несколько секунд видно старую модель без оверлея.
let homeMounted = false;
let homeHidden = false;

function updateSurface(): void {
  const paused = homeHidden || !homeMounted;
  engine?.setPaused(paused);
  const surface = !engine ? 'absent' : paused ? 'paused' : 'mounted';
  if (surface !== useAvatarStore.getState().surface) useAvatarStore.setState({ surface });
}

export function getAvatarEngine(): AvatarEngine | null {
  return engine;
}

// Движок Home — цель для VRMA-клипов агента (домен `animations:`). Регистрация
// модульная и одноразовая: геттер живой, пауза/отсутствие движка учитываются
// клиентом на каждом запросе (ответит 'hidden'). В окне-компаньоне этот геттер
// всегда null — там своя цель (pages/Companion).
registerAnimationTarget(() => engine);

// hide-to-tray: окно Home спрятано в трей → пауза рендер-цикла. Фоновый
// троттлинг у спрятанного окна снят (main, background-throttling.ts — VAD/насос
// компаньона живут), поэтому rAF сам НЕ останавливается — без явной паузы скрытая
// сцена продолжала бы жечь GPU. Показ окна возвращает рендер, только если Home
// сейчас смонтирован (после навигации движок паузит unmountAvatar, в режиме
// компаньона он вовсе уничтожен — engine null, опциональная цепочка это гасит).
// Вторичные окна события не получают (main шлёт адресно окну Home).
window.electronTray.onVisibility((hidden) => {
  homeHidden = hidden;
  updateSurface();
});

// Фокус приложения (доработка окна чата): движок тротлит рендер
// вне фокуса СВОЕГО окна (idleWhenUnfocused → 8 FPS), но фокус в другом НАШЕМ
// окне (чат/approval) — пользователь всё ещё смотрит на аватар. Main сводит
// app-события фокуса в булево «хоть одно окно приложения в фокусе» и пушит его
// сюда (адресно окну Home); держим последнее значение — движок пересоздаётся
// (режим компаньона), mountAvatar применяет его к свежему инстансу. Фокус
// сторонних приложений тротлит как раньше — оптимизация сохраняется.
let appFocusHold = false;
window.electronAppFocus.onChanged((focused) => {
  appFocusHold = focused;
  engine?.setExternalFocusHold(focused);
});
// Догон стартового значения (перезагрузка renderer'а в dev, порядок событий).
void window.electronAppFocus
  .get()
  .then((focused) => {
    appFocusHold = focused;
    engine?.setExternalFocusHold(focused);
  })
  .catch((err) => console.error('[AvatarHost] appFocus.get failed:', err));

/**
 * Загрузить модель `id` в движок с показом оверлея. Guard: повторный вызов для
 * уже грузящегося id отбрасывается сразу (currentLoad ставится синхронно, до
 * любого await) — иначе повторный mountAvatar в dev StrictMode
 * запустил бы одну и ту же модель дважды.
 */
async function loadAvatarIntoEngine(id: string): Promise<void> {
  if (!engine || id === currentLoad?.id) return;
  const request = { id };
  currentLoad = request;
  loadedAvatarId = null;
  const isCurrent = (): boolean => currentLoad === request;
  // loading поднимаем СРАЗУ, до медленного IPC-фетча байтов: оверлей на видимом
  // Home накрывает весь переход (включая загрузку ~20 МБ), старой модели не видно.
  useAvatarStore.setState({ loading: true, progress: null, error: null });
  try {
    await loadAvatarById(engine, id, isCurrent);
    if (!isCurrent()) return;
    loadedAvatarId = id;
    useAvatarStore.setState({ loading: false });
  } catch (err) {
    if (!isCurrent()) return;
    console.error('[AvatarHost] Failed to load avatar:', err);
    useAvatarStore.setState({
      loading: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    if (isCurrent()) currentLoad = null;
  }
}

/**
 * Сверить выбранный аватар с загруженным и перегрузить при отличии. Покрывает и
 * первичную загрузку (loadedAvatarId === null → грузим), и смену выбора. Зовётся
 * при показе Home — загрузка идёт на видимом движке, оверлей корректно накрывает.
 */
async function reconcileSelected(): Promise<void> {
  const request = ++selectionRequest;
  try {
    const selected = await window.electronAvatars.getSelected();
    if (request !== selectionRequest || !homeMounted) return;
    if (!selected) {
      useAvatarStore.setState({ loading: false, error: 'No avatar available to load' });
      return;
    }
    if (selected !== loadedAvatarId) await loadAvatarIntoEngine(selected);
  } catch (err) {
    if (request !== selectionRequest || !homeMounted) return;
    console.error('[AvatarHost] Failed to check selected avatar:', err);
  }
}

/** Прикрепить аватар к контейнеру Home (создаёт движок при первом вызове). */
export function mountAvatar(container: HTMLElement): void {
  // Сначала в DOM — движок при создании берёт размер от хоста.
  container.appendChild(host);
  homeMounted = true;

  if (!engine) {
    engine = createAvatarEngine(host, {
      // Аудио-шина — источник звука/внимания: липсинк под TTS System 2 и
      // микрореакция «слушаю» на голос/печать пользователя.
      audio: { ...audioBusProvider, isConversationBusy },
      readLipWeights,
      createBodyLayer: __UVI_OPENANI__ ? createBodyLayer : undefined,
      getAnimationSettings: HAS_ANIMATION_SETTINGS ? getAnimationSettings : undefined,
      onLoadStart: () => useAvatarStore.setState({ loading: true, progress: null, error: null }),
      onLoadProgress: (progress) => useAvatarStore.setState({ progress }),
      // Успех и ошибку публикует только актуальный запрос loadAvatarIntoEngine.
    });

    // Свежесозданному движку — текущий держатель фокуса приложения (значение
    // могло измениться, пока движка не было: режим компаньона его уничтожает).
    engine.setExternalFocusHold(appFocusHold);

    // Восстановить сохранённое положение/масштаб (electron-store). Порядок не
    // важен: setModelTransform до загрузки модели просто запомнит значения.
    const target = engine;
    window.electronAvatar
      .getTransform()
      .then((saved) => {
        if (saved && target === engine) target.setModelTransform(saved);
      })
      .catch((err) => console.error('[AvatarHost] Failed to restore avatar transform:', err));
  }

  // Первичная загрузка ИЛИ перегрузка при сменившемся выборе — всегда на видимом
  // Home (оверлей корректно накрывает). Guard в loadAvatarIntoEngine гасит дубль
  // от повторного вызова mountAvatar в dev StrictMode.
  void reconcileSelected();

  updateSurface();
}

/**
 * Сигнал из каталога о смене выбранного аватара. Грузим только когда Home открыт
 * (оверлей виден); если Home не на экране — НЕ грузим на скрытом/паузном движке
 * (иначе при возврате видно старую модель без оверлея), mountAvatar сам перегрузит
 * при следующем заходе (сверка loadedAvatarId). Окно-компаньон сюда не входит —
 * оно подхватывает новый аватар при следующем открытии.
 */
export function reloadSelectedAvatar(): Promise<void> {
  if (!engine || !homeMounted) return Promise.resolve();
  return reconcileSelected();
}

/** Отцепить аватар от страницы: пауза рендера + изъятие хоста из DOM. */
export function unmountAvatar(): void {
  host.remove();
  homeMounted = false;
  updateSurface();
}

/**
 * Полностью уничтожить движок Home (освободить WebGL-контекст, текстуры, GPU-
 * ресурсы) — в отличие от unmountAvatar, который лишь ставит на паузу. Используется
 * на время режима компаньона: аватар живёт в отдельном окне, держать второй
 * резидентный контекст на Home незачем. Следующий mountAvatar пересоздаст движок и
 * заново загрузит модель (со стандартным лоадером, как при первом запуске).
 */
export function disposeAvatar(): void {
  if (engine) {
    engine.dispose();
    engine = null;
  }
  loadedAvatarId = null; // движок уничтожен — следующий mountAvatar создаст и загрузит заново
  currentLoad = null;
  selectionRequest++;
  homeMounted = false;
  host.remove();
  // Вернуть состояние «загрузка»: при следующем mountAvatar лоадер покажется как
  // при первом старте (visible гейтится !companionActive на стороне Home).
  useAvatarStore.setState({ surface: 'absent', loading: true, progress: null, error: null });
}
