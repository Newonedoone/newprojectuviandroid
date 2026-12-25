import type { WebContents } from 'electron';

// Держатели отключённого background-троттлинга окна Home.
//
// Chromium в скрытом/неактивном окне душит таймеры (~1 Гц), а с выключенным
// троттлингом продолжает гнать и rAF. Троттлинг нужно снимать, пока Home
// «работает фоном», и таких условий три НЕЗАВИСИМЫХ (могут пересекаться):
// - активен компаньон: 30fps-насос аудио-кадров companion-link + System 2 живут
//   в Home (прежде ipc/companion.ts дёргал setBackgroundThrottling напрямую);
// - окно спрятано в трей (hide-to-tray): ALWAYS-прослушивание/VAD и воспроизведение
//   TTS не должны замирать;
// - открыто Chat Window: владелец сессий и живой AgentClient —
//   Home; он гонит окну чата кадры состояния и исполняет его команды, поэтому
//   спрятанный в трей Home не должен замораживать переписку в открытом окне чата.
// Поэтому не булев тогл, а именованные держатели: троттлинг возвращается, только
// когда сняты ВСЕ (иначе закрытие компаньона при спрятанном окне «включало» бы
// троттлинг обратно и наоборот).

let homeWebContents: WebContents | null = null;
let companionHold = false;
let hiddenHold = false;
let chatWindowHold = false;

function apply(): void {
  if (homeWebContents && !homeWebContents.isDestroyed()) {
    homeWebContents.setBackgroundThrottling(!(companionHold || hiddenHold || chatWindowHold));
  }
}

/** Привязать webContents окна Home (зовётся из createWindow). */
export function bindHomeWebContents(webContents: WebContents): void {
  homeWebContents = webContents;
  apply();
}

/** Держатель «компаньон активен» (ipc/companion.ts: start/closed). */
export function setCompanionThrottlingHold(on: boolean): void {
  companionHold = on;
  apply();
}

/** Держатель «окно Home спрятано в трей» (window.ts: hide/show). */
export function setHomeHiddenThrottlingHold(on: boolean): void {
  hiddenHold = on;
  apply();
}

/** Держатель «открыто Chat Window» (ipc/chat-window.ts: open/closed). */
export function setChatWindowThrottlingHold(on: boolean): void {
  chatWindowHold = on;
  apply();
}
