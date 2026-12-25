// ============================================
// ANIMATION MUSIC — mp3-сопровождение VRMA-клипов (музыка)
// ============================================
// Отдельный аудио-тракт для музыки анимаций. НАМЕРЕННО не через audio-bus:
// шина — тракт голоса агента, на её анализаторе построен липсинк и флаги
// isSpeaking рефлексов — музыка в том же графе заставила бы аватара «говорить»
// ртом под бит и глушила бы речевые слои. Здесь — простой HTMLAudioElement из
// Blob URL: воспроизводит сам renderer (Chromium), микшируется с TTS свободно,
// системная громкость влияет как на любое аудио приложения.
//
// Жизненный цикл трека = жизненный цикл клипа: play() вызывается вместе с
// запуском анимации, stop(handle) — из onEnd-колбэка движка (штатное затухание,
// stop_animation, вытеснение, смена модели). Новый play() сам глушит предыдущий
// трек; stop с устаревшим handle — no-op (страховка от гонок вытеснения).

const MUSIC_CONFIG = {
  volume: 0.35, // громкость музыки ОТ громкости приложения (голос агента = 1.0)
  // Короткий вход с нуля: mp3, обрезанный не по нулевой амплитуде, при мгновенном
  // старте даёт слышимый щелчок из динамиков — ramp его убирает.
  fadeInSec: 0.25,
  fadeOutSec: 0.5, // затухание при остановке (синхронно фейд-ауту клипа)
};

interface ActiveTrack {
  handle: number;
  el: HTMLAudioElement;
  url: string;
  fadeTimer: number | null;
  fading: 'in' | 'out' | null;
}

let nextHandle = 1;
let active: ActiveTrack | null = null;

function disposeTrack(track: ActiveTrack): void {
  if (track.fadeTimer !== null) window.clearInterval(track.fadeTimer);
  track.el.pause();
  track.el.src = '';
  URL.revokeObjectURL(track.url);
}

// Плавный вход с нуля до рабочей громкости (запускается, когда play() реально начал
// воспроизведение — до этого ramp прошёл бы в тишине и щелчок остался бы).
function fadeIn(track: ActiveTrack): void {
  const stepMs = 50;
  const step = MUSIC_CONFIG.volume / Math.max(1, (MUSIC_CONFIG.fadeInSec * 1000) / stepMs);
  track.fading = 'in';
  track.fadeTimer = window.setInterval(() => {
    const next = track.el.volume + step;
    if (next >= MUSIC_CONFIG.volume) {
      track.el.volume = MUSIC_CONFIG.volume;
      if (track.fadeTimer !== null) window.clearInterval(track.fadeTimer);
      track.fadeTimer = null;
      track.fading = null;
      return;
    }
    track.el.volume = next;
  }, stepMs);
}

// Плавное затухание громкости → пауза и освобождение ресурсов. Обрывает идущий
// fade-in (стоп может прийти во время входа) и затухает от текущей громкости.
function fadeOutAndDispose(track: ActiveTrack): void {
  if (track.fading === 'out') return; // уже затухает
  if (track.fadeTimer !== null) window.clearInterval(track.fadeTimer);
  const stepMs = 50;
  const step = track.el.volume / Math.max(1, (MUSIC_CONFIG.fadeOutSec * 1000) / stepMs);
  track.fading = 'out';
  track.fadeTimer = window.setInterval(() => {
    const next = track.el.volume - step;
    if (next <= 0.01) {
      disposeTrack(track);
      return;
    }
    track.el.volume = next;
  }, stepMs);
}

/**
 * При запуске нового трека останавливаем предыдущий. Возвращаем ID для
 * адресной остановки. Ошибки воспроизведения записываем в журнал, чтобы
 * клип мог продолжаться без музыки.
 */
export function playAnimationMusic(bytes: Uint8Array): number {
  if (active) {
    fadeOutAndDispose(active);
    active = null;
  }
  const handle = nextHandle++;
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const url = URL.createObjectURL(new Blob([buffer as ArrayBuffer], { type: 'audio/mpeg' }));
  const el = new Audio(url);
  el.volume = 0; // старт с нуля — рабочую громкость набирает fadeIn после начала звука
  const track: ActiveTrack = { handle, el, url, fadeTimer: null, fading: null };
  el.onended = () => {
    // Трек короче клипа — просто закончился; ресурсы освобождаем сразу.
    if (active?.handle === handle) active = null;
    disposeTrack(track);
  };
  el.play()
    .then(() => {
      // Стоп мог прийти, пока play() стартовал — затухание не перебиваем.
      if (track.fading !== 'out') fadeIn(track);
    })
    .catch((err) => {
      console.warn('[AnimationMusic] Failed to start clip music:', err);
      if (active?.handle === handle) active = null;
      disposeTrack(track);
    });
  active = track;
  return handle;
}

/** Остановить трек по handle (no-op, если его уже сменил новый play или он доиграл). */
export function stopAnimationMusic(handle: number): void {
  if (!active || active.handle !== handle) return;
  const track = active;
  active = null;
  fadeOutAndDispose(track);
}
