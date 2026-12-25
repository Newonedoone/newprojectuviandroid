// ============================================
// VOICE INPUT — микрофон + Silero VAD
// ============================================
// Обёртка над @ricky0123/vad-web (Silero VAD через onnxruntime-web) с двумя
// режимами взаимодействия. Звук микрофона используется ТОЛЬКО для STT и никогда
// не попадает в липсинковую аудио-шину.
//
//   'always' — непрерывно, VAD-гейтед. onSpeechEnd отдаёт обрезанную реплику;
//              фоновый шум между речью отфильтрован VAD'ом.
//   'ptt'    — push-to-talk. VAD стоит на паузе; пока юзер держит кнопку,
//              копим каждый обработанный кадр и на отпускании сбрасываем весь
//              буфер одной репликой. Детерминированно — не ждём таймаута
//              конца речи у VAD.

import { MicVAD, getDefaultRealTimeVADOptions } from '@ricky0123/vad-web';
import { COGNITIVE_CONFIG as CFG, type VoiceMode } from './config';

export type MicState = 'off' | 'idle' | 'listening';

// ── Эффективный тюнинг VAD ──────────────────────────────────────
// Дефолты vad-web для текущей модели + наши переопределения (preSpeechPadMs).
// Спекулятивный сегментер ниже зеркалит пороги/счётчики frame-processor'а по ЭТИМ
// значениям — источник один, при апдейте библиотеки дрейфа не будет. redemptionMs
// НЕ переопределяем намеренно: терпеливый хвост (~1.4 с) защищает wake-word-
// сегментацию («Юви, э-э-э… сделай X» не рвётся на паузе размышления); его цену
// для латентности снимает спекулятивный ранний STT, а не укорачивание.
const VAD_DEFAULTS = getDefaultRealTimeVADOptions(CFG.voice.model);
const VAD_TUNING = {
  positiveSpeechThreshold: VAD_DEFAULTS.positiveSpeechThreshold,
  negativeSpeechThreshold: VAD_DEFAULTS.negativeSpeechThreshold,
  redemptionMs: VAD_DEFAULTS.redemptionMs,
  minSpeechMs: VAD_DEFAULTS.minSpeechMs,
  preSpeechPadMs: CFG.voice.preSpeechPadMs,
};

// Длительность кадра VAD в мс (v5 — 512 сэмплов @16кГц = 32 мс, legacy — 1536 = 96).
const FRAME_MS = (CFG.voice.model === 'v5' ? 512 : 1536) / 16;

// После завершения реплики убираем из записи для STT лишнюю тишину.
// Оставляем tailSilenceKeepMs, чтобы не обрезать конец слова. Само время
// ожидания VAD не меняем, поскольку от него зависят границы реплик.
function trimTailSilence(audio: Float32Array): Float32Array {
  const cutMs = VAD_TUNING.redemptionMs - CFG.voice.tailSilenceKeepMs;
  const cut = Math.floor((cutMs / 1000) * 16000);
  if (cut <= 0 || audio.length - cut < CFG.voice.minSpeechSamples) return audio;
  return audio.subarray(0, audio.length - cut);
}

/**
 * Источник захвата реплики (wake word): непрерывный ALWAYS против
 * явных жестов (PTT-удержание, one-shot хоткей). Main гейтит по имени только
 * 'always'-захваты, поэтому тег ставится на уровне реплики — «main помнит текущий
 * режим» дал бы гонку при переключении режима между захватом и обработкой.
 */
export type CaptureSource = 'always' | 'ptt' | 'oneshot';

// Сколько мс провала ниже порога речи терпит счётчик barge-in, прежде чем
// сбросить накопление: гасит естественные микропаузы между словами/слогами, не
// сбрасывая прогресс. Дольше провал → это уже не речь, сбрасываем.
const BARGE_IN_GAP_TOLERANCE_MS = 250;

/** Параметры гейта barge-in (строгость перебивания в ALWAYS). */
export interface BargeInConfig {
  graceMs: number;
  sustainMs: number;
  threshold: number;
}

export interface VoiceInputCallbacks {
  /** Захваченная реплика (Float32Array @16kHz) + источник захвата. */
  onUtterance?: (audio: Float32Array, source: CaptureSource) => void;
  /** Состояние для UI: 'off' | 'idle' | 'listening'. */
  onStateChange?: (state: MicState) => void;
  /** Сработал гейт перебивания (barge-in) пока агент говорит — см. armBargeIn(). */
  onBargeIn?: () => void;
  /**
   * Спекулятивная реплика: пауза ≥ pauseMs внутри сегмента —
   * накопленный звук (с пре-роллом, без хвоста тишины) можно отправить в STT
   * заранее. Если речь возобновится, следом придёт onSpeculativeCancel.
   */
  onSpeculativeUtterance?: (audio: Float32Array) => void;
  /** Речь после спекулятивного выстрела возобновилась / сегмент умер — спекуляция недействительна. */
  onSpeculativeCancel?: () => void;
}

export class VoiceInput {
  mode: VoiceMode = CFG.voice.mode;
  enabled = false;
  holding = false; // кнопка/клавиша PTT сейчас удерживается

  private readonly onUtterance: (audio: Float32Array, source: CaptureSource) => void;
  private readonly onStateChange: (state: MicState) => void;
  private readonly onBargeIn: () => void;
  private readonly onSpeculativeUtterance: (audio: Float32Array) => void;
  private readonly onSpeculativeCancel: () => void;
  private vad: MicVAD | null = null;
  private pttFrames: Float32Array[] = []; // накопленные кадры за время PTT-удержания
  // One-shot захват (глобальный хоткей компаньона): слушаем одну реплику и сами
  // завершаем по концу речи (VAD), даже в режиме 'ptt'. См. captureOnce().
  private oneShotActive = false;
  private oneShotTimer: ReturnType<typeof setTimeout> | null = null;

  // --- Barge-in (перебивание в ALWAYS) ---
  // Гейт активен только пока «взведён» (armBargeIn — агент говорит И фича вкл).
  // cfg=null → фича выключена. Считаем устойчивую речь выше порога с учётом grace.
  private bargeInCfg: BargeInConfig | null = null;
  private bargeInArmed = false;
  private bargeInSinceArmMs = 0; // прошло мс с момента взвода (для grace-окна)
  private bargeInRunMs = 0; // накоплено мс речи выше порога (с терпимостью к провалам)
  private bargeInGapMs = 0; // длительность текущего провала ниже порога

  // --- Спекулятивный ранний STT ---
  // Зеркало сегмента frame-processor'а: vad-web свой буфер до onSpeechEnd не отдаёт,
  // поэтому копим кадры сами (onFrameProcessed) и считаем тишину тем же счётчиком,
  // что redemption (< negativeThreshold — инкремент, ≥ positiveThreshold — сброс,
  // между порогами — нейтрально). Только ALWAYS/one-shot; в PTT конец реплики
  // детерминирован отпусканием клавиши, спекулировать не над чем.
  private specPreRing: Float32Array[] = []; // пре-ролл до онсета (кап preSpeechPadFrames)
  private specFrames: Float32Array[] = []; // кадры текущего сегмента (с пре-роллом)
  private specSamples = 0; // суммарная длина specFrames в сэмплах
  private specSpeaking = false; // зеркало speaking frame-processor'а
  private specSilenceMs = 0; // подряд тишины ниже negativeSpeechThreshold
  private specSpeechFrames = 0; // кадров ≥ positiveSpeechThreshold за сегмент
  private specFired = false; // спекуляция для текущей паузы отправлена
  private specOverflow = false; // сегмент превысил кап — без спекуляций до его конца

  constructor({
    onUtterance,
    onStateChange,
    onBargeIn,
    onSpeculativeUtterance,
    onSpeculativeCancel,
  }: VoiceInputCallbacks = {}) {
    this.onUtterance = onUtterance || ((): void => undefined);
    this.onStateChange = onStateChange || ((): void => undefined);
    this.onBargeIn = onBargeIn || ((): void => undefined);
    this.onSpeculativeUtterance = onSpeculativeUtterance || ((): void => undefined);
    this.onSpeculativeCancel = onSpeculativeCancel || ((): void => undefined);
  }

  /** Установить пресет строгости barge-in (null — фича выключена). */
  setBargeInConfig(cfg: BargeInConfig | null): void {
    this.bargeInCfg = cfg;
    if (!cfg) this.disarmBargeIn();
  }

  /** Взвести гейт (агент начал говорить). No-op вне ALWAYS / при выключенной фиче. */
  armBargeIn(): void {
    if (!this.bargeInCfg || this.mode !== 'always') return;
    this.bargeInArmed = true;
    this.bargeInSinceArmMs = 0;
    this.bargeInRunMs = 0;
    this.bargeInGapMs = 0;
  }

  /** Снять гейт (агент замолчал / фича выключена / смена режима). */
  disarmBargeIn(): void {
    this.bargeInArmed = false;
  }

  // Инициализация в полёте. MicVAD.new на слабой машине (старый CPU + HDD) занимает
  // десятки секунд (смоук Lubuntu 24.04: 33–41 с), и повторные клики по
  // микрофону за это время проходили гард `enabled` — он выставляется только ПОСЛЕ
  // await, — каждый создавал ещё один MicVAD с собственным захватом микрофона, а
  // разбирался потом только последний (остальные держали микрофон до перезапуска).
  // Один промис на всех: повторный enable() возвращает его (клик во время загрузки —
  // no-op), disable() дожидается и разбирает уже готовый экземпляр.
  private enabling: Promise<void> | null = null;

  // Захватить микрофон и построить VAD-граф. Триггерит запрос разрешения.
  // В 'always' начинает слушать сразу; в 'ptt' стоит на паузе до удержания.
  async enable(): Promise<void> {
    if (this.enabled) return;
    if (this.enabling) return this.enabling;
    this.enabling = this.buildVad().finally(() => {
      this.enabling = null;
    });
    return this.enabling;
  }

  private async buildVad(): Promise<void> {
    // MIME-безопасные URL для рантайм-артефактов onnxruntime-web — до сборки
    // VAD (см. resolveOrtWasmPaths ниже, зачем это нужно в проде).
    const ortWasmPaths = await resolveOrtWasmPaths(CFG.voice.onnxWASMBasePath);

    this.vad = await MicVAD.new({
      model: CFG.voice.model,
      baseAssetPath: CFG.voice.baseAssetPath,
      onnxWASMBasePath: CFG.voice.onnxWASMBasePath,

      // Пре-ролл до онсета речи: дефолтные 800 мс тишины STT не
      // нужны. Остальные параметры frame-processor'а (пороги, redemptionMs,
      // minSpeechMs) остаются дефолтными — см. VAD_TUNING выше.
      preSpeechPadMs: VAD_TUNING.preSpeechPadMs,

      // ortConfig вызывается ПОСЛЕ того, как vad-web выставит
      // ort.env.wasm.wasmPaths из onnxWASMBasePath — это штатный хук для
      // переопределения. Подменяем базовый путь на файловую карту, где .mjs-glue
      // — Blob URL с корректным JS MIME: прод-сборка грузится независимо от
      // того, как статика отдаёт .mjs. (logLevel:'error' — как дефолт vad-web.)
      ortConfig: (ort) => {
        ort.env.logLevel = 'error';
        ort.env.wasm.wasmPaths = ortWasmPaths;
      },

      // КРИТИЧНО: у MicVAD по умолчанию startOnLoad:true — непрерывный захват
      // микрофона + инференс Silero сразу после создания. Мы рулим start()/
      // pause() сами — в PTT между нажатиями VAD (и микрофон) полностью
      // простаивают, а не жгут CPU на инференсе впустую.
      startOnLoad: false,

      onSpeechStart: (): void => {
        if (this.mode === 'always' || this.oneShotActive) this.onStateChange('listening');
        // Речь пошла — снимаем таймаут «молчания после нажатия»; конец поймает VAD.
        if (this.oneShotActive) this.clearOneShotTimeout();
      },

      onSpeechEnd: (audio): void => {
        // Хвост redemption-тишины в STT не возим; спекуляция
        // сегмента (если была) «передаётся» финальной реплике — resetSpeculation
        // с commit НЕ шлёт отмену, agent-client привяжет её id к utterance.
        const trimmed = trimTailSilence(audio);
        // One-shot (хоткей): завершаем захват по концу речи и в 'ptt'-режиме тоже.
        if (this.oneShotActive) {
          this.oneShotActive = false;
          this.clearOneShotTimeout();
          this.vad?.pause();
          this.resetSpeculation(true);
          this.onStateChange('idle');
          this.emit(trimmed, 'oneshot');
          return;
        }
        // PTT собирает звук через накопление кадров, так что собственные
        // сегменты конца речи VAD'а там игнорируем.
        if (this.mode === 'always') {
          this.resetSpeculation(true);
          this.onStateChange('idle');
          this.emit(trimmed, 'always');
        }
      },

      // Сегмент оказался короче minSpeechMs — vad-web его отбросил; фантомную
      // спекуляцию (штатно её нет — см. гейт minSpeechFrames) отменяем.
      onVADMisfire: (): void => {
        this.resetSpeculation(false);
      },

      onFrameProcessed: (probs, frame): void => {
        // frame переиспользуется ворклетом — копируем перед буферизацией.
        if (this.mode === 'ptt' && this.holding) this.pttFrames.push(frame.slice());
        if (this.bargeInArmed && this.bargeInCfg) this.feedBargeIn(probs.isSpeech, frame.length);
        // Спекулятивный сегментер — только VAD-ведомые захваты.
        if ((this.mode === 'always' || this.oneShotActive) && CFG.voice.speculativeStt.enabled) {
          this.feedSpeculative(probs.isSpeech, frame);
        }
      },
    });

    this.enabled = true;

    if (this.mode === 'always') {
      this.vad.start();
      this.onStateChange('idle');
    } else {
      this.onStateChange('idle');
    }
  }

  // Отпустить микрофон и разобрать VAD. Безопасно звать при уже выключенном.
  async disable(): Promise<void> {
    // Выключение во время инициализации (dispose, режим редактирования): дождаться
    // её и разобрать готовый экземпляр — иначе он появился бы уже без владельца.
    if (this.enabling) {
      try {
        await this.enabling;
      } catch {
        /* инициализация не удалась — выключать нечего */
      }
    }
    if (!this.enabled) return;
    this.holding = false;
    this.oneShotActive = false;
    this.clearOneShotTimeout();
    this.disarmBargeIn();
    this.resetSpeculation(false);
    this.pttFrames = [];
    try {
      await this.vad?.destroy();
    } catch {
      /* ignore */
    }
    this.vad = null;
    this.enabled = false;
    this.onStateChange('off');
  }

  async toggle(): Promise<void> {
    if (this.enabled) await this.disable();
    else await this.enable();
  }

  // Переключение 'always' ↔ 'ptt' на лету.
  async setMode(mode: VoiceMode): Promise<void> {
    if (mode !== 'always' && mode !== 'ptt') return;
    if (this.mode === mode) return;
    this.mode = mode;
    this.disarmBargeIn(); // взвод заново — через armBargeIn при следующей речи агента
    this.resetSpeculation(false); // сегмент в полёте обесценился вместе с режимом

    if (!this.enabled || !this.vad) return;

    if (mode === 'always') {
      this.holding = false;
      this.oneShotActive = false;
      this.clearOneShotTimeout();
      this.pttFrames = [];
      this.vad.start();
      this.onStateChange('idle');
    } else {
      this.vad.pause();
      this.onStateChange('idle');
    }
  }

  // --- Управление push-to-talk (no-op, если выключено или не PTT-режим) ---
  async pttPress(): Promise<void> {
    if (!this.enabled || this.mode !== 'ptt' || this.holding || !this.vad) return;
    this.holding = true;
    this.pttFrames = [];
    this.onStateChange('listening');
    this.vad.start();
  }

  async pttRelease(): Promise<void> {
    if (!this.enabled || this.mode !== 'ptt' || !this.holding) return;
    this.holding = false;
    this.vad?.pause();

    const frames = this.pttFrames;
    this.pttFrames = [];
    this.onStateChange('idle');

    if (frames.length) this.emit(concatFloat32(frames), 'ptt');
  }

  // --- One-shot захват по хоткею (слушает одну реплику, авто-стоп по тишине) ---
  // Старт прослушки на одну реплику; конец ловит VAD (onSpeechEnd) — работает и в
  // 'ptt'-режиме. В 'always' VAD уже слушает непрерывно, отдельный one-shot не нужен.
  async captureOnce(): Promise<void> {
    if (!this.enabled || !this.vad) return;
    if (this.mode === 'always') return; // уже слушаем непрерывно
    if (this.oneShotActive || this.holding) return; // уже идёт захват
    this.oneShotActive = true;
    this.pttFrames = [];
    this.resetSpeculation(false); // чистый лист для VAD-ведомого захвата
    this.onStateChange('listening');
    this.vad.start();
    this.armOneShotTimeout();
  }

  private armOneShotTimeout(): void {
    this.clearOneShotTimeout();
    // Нет начала речи за таймаут (нажали и молчат) → снять прослушку.
    this.oneShotTimer = setTimeout(() => {
      if (!this.oneShotActive) return;
      this.oneShotActive = false;
      this.oneShotTimer = null;
      this.vad?.pause();
      this.resetSpeculation(false);
      this.onStateChange('idle');
    }, CFG.voice.oneShotTimeoutMs);
  }

  private clearOneShotTimeout(): void {
    if (this.oneShotTimer) {
      clearTimeout(this.oneShotTimer);
      this.oneShotTimer = null;
    }
  }

  // Прогон гейта barge-in по одному кадру (вызывается только пока взведён).
  // isSpeech — вероятность речи Silero; samples — длина кадра (для перевода в мс).
  // Накапливаем ВРЕМЯ речи выше порога; короткие провалы (паузы между словами/
  // слогами) до BARGE_IN_GAP_TOLERANCE_MS не сбрасывают счётчик — иначе из-за
  // естественных микропауз непрерывную речь почти не накопить и перебить нельзя.
  private feedBargeIn(isSpeech: number, samples: number): void {
    const cfg = this.bargeInCfg;
    if (!cfg) return;
    const ms = (samples / 16000) * 1000;
    this.bargeInSinceArmMs += ms;
    if (this.bargeInSinceArmMs < cfg.graceMs) return; // grace: онсет речи агента пропускаем
    if (isSpeech >= cfg.threshold) {
      this.bargeInGapMs = 0;
      this.bargeInRunMs += ms;
      if (this.bargeInRunMs >= cfg.sustainMs) {
        this.bargeInArmed = false; // одно срабатывание на взвод
        this.onBargeIn();
      }
    } else {
      this.bargeInGapMs += ms;
      if (this.bargeInGapMs >= BARGE_IN_GAP_TOLERANCE_MS) this.bargeInRunMs = 0; // провал затянулся — сброс
    }
  }

  private emit(audio: Float32Array, source: CaptureSource): void {
    if (!audio || audio.length < CFG.voice.minSpeechSamples) return;
    this.onUtterance(audio, source);
  }

  // --- Спекулятивный ранний STT ---
  // Прогон сегментера по одному кадру. Зеркалит frame-processor vad-web: кадр
  // ≥ positiveThreshold — речь (сброс счётчика тишины), кадр < negativeThreshold —
  // тишина (инкремент), кадры между порогами нейтральны (счётчики не трогают).
  private feedSpeculative(prob: number, frame: Float32Array): void {
    const isSpeech = prob >= VAD_TUNING.positiveSpeechThreshold;

    if (!this.specSpeaking) {
      // Пре-ролл: кольцо последних preSpeechPadFrames кадров до онсета (как
      // audioBuffer frame-processor'а вне речи). frame переиспользуется ворклетом —
      // копия обязательна.
      this.specPreRing.push(frame.slice());
      if (isSpeech) {
        this.specSpeaking = true;
        this.specFrames = this.specPreRing;
        this.specPreRing = [];
        this.specSamples = this.specFrames.reduce((n, f) => n + f.length, 0);
        this.specSpeechFrames = 1;
        this.specSilenceMs = 0;
      } else {
        const maxPre = Math.floor(VAD_TUNING.preSpeechPadMs / FRAME_MS);
        while (this.specPreRing.length > maxPre) this.specPreRing.shift();
      }
      return;
    }

    if (!this.specOverflow) {
      this.specFrames.push(frame.slice());
      this.specSamples += frame.length;
      if (this.specSamples > CFG.voice.speculativeStt.maxUtteranceSec * 16000) {
        // Сверхдлинный сегмент (фоновый монолог): спекуляции для него не жжём и
        // буфер-зеркало отпускаем — финальный путь отработает как раньше.
        this.specOverflow = true;
        this.specFrames = [];
        this.specSamples = 0;
        this.cancelSpeculation();
      }
    }

    if (isSpeech) {
      this.specSpeechFrames++;
      this.specSilenceMs = 0;
      // Речь возобновилась после выстрела — спекулятивный транскрипт неполон.
      this.cancelSpeculation();
    } else if (prob < VAD_TUNING.negativeSpeechThreshold) {
      this.specSilenceMs += FRAME_MS;
      this.maybeFireSpeculation();
    }
  }

  // Выстрел спекуляции: пауза добралась до порога, сегмент «настоящий» (зеркало
  // minSpeechFrames — сегмент, который VAD признает misfire'ом, не спекулируем).
  private maybeFireSpeculation(): void {
    if (this.specFired || this.specOverflow) return;
    if (this.specSilenceMs < CFG.voice.speculativeStt.pauseMs) return;
    if (this.specSpeechFrames < Math.floor(VAD_TUNING.minSpeechMs / FRAME_MS)) return;
    // Хвост паузы сверх tailSilenceKeepMs не кладём — та же гигиена, что у
    // финального сегмента (trimTailSilence): звук совпадает с финальным byte-в-byte
    // с точностью до пары кадров.
    const cutMs = Math.max(0, this.specSilenceMs - CFG.voice.tailSilenceKeepMs);
    const cut = Math.floor((cutMs / 1000) * 16000);
    const audio = concatFloat32(this.specFrames);
    const trimmed = cut > 0 && audio.length > cut ? audio.subarray(0, audio.length - cut) : audio;
    if (trimmed.length < CFG.voice.minSpeechSamples) return;
    this.specFired = true;
    this.onSpeculativeUtterance(trimmed);
  }

  // Отменить отправленную спекуляцию (если была) — речь возобновилась / сегмент умер.
  private cancelSpeculation(): void {
    if (!this.specFired) return;
    this.specFired = false;
    this.onSpeculativeCancel();
  }

  // Сброс сегментера. commit=true — сегмент завершился штатно (onSpeechEnd):
  // активная спекуляция «передаётся» финальной реплике (agent-client привяжет её id
  // к utterance), отмену НЕ шлём. commit=false — сегмент умер (misfire/выключение/
  // смена режима): висящую спекуляцию отменяем.
  private resetSpeculation(commit: boolean): void {
    if (!commit) this.cancelSpeculation();
    this.specFired = false;
    this.specPreRing = [];
    this.specFrames = [];
    this.specSamples = 0;
    this.specSpeaking = false;
    this.specSilenceMs = 0;
    this.specSpeechFrames = 0;
    this.specOverflow = false;
  }
}

// ── Загрузка glue onnxruntime-web (прод-безопасная) ─────────────────────────
// onnxruntime-web подгружает свой JS-glue (ort-wasm-simd-threaded.mjs) рантайм-
// import()'ом. Браузер требует для module script JS-MIME, а статика/дев-сервер
// могут отдавать .mjs иначе (в dev Vite вообще запрещает импорт из public/).
// Портируемое решение, работающее на любом хосте без серверной настройки:
// фетчим glue сами и отдаём ort'у Blob URL с правильным MIME через файловую
// карту wasmPaths. Бинарь .wasm грузится как ArrayBuffer (его MIME не важен) —
// указываем прямо на вендоренный файл. Кэш на время жизни страницы, чтобы
// вкл/выкл микрофона не перефетчивал и не плодил object URL.
//
// NOTE: ключи объектной формы wasmPaths — ТИП артефакта (`mjs` / `wasm`), а не
// имена файлов. С неверными ключами ort молча игнорирует карту и импортирует
// glue относительно своего бандла — это и был исходный баг.
let _ortWasmPaths: { mjs: string; wasm: string } | null = null;

async function resolveOrtWasmPaths(base: string): Promise<{ mjs: string; wasm: string }> {
  if (_ortWasmPaths) return _ortWasmPaths;

  const glueURL = base + 'ort-wasm-simd-threaded.mjs';
  const res = await fetch(glueURL);
  if (!res.ok) throw new Error(`VAD glue fetch ${res.status} @ ${glueURL}`);
  const source = await res.text();
  const blobURL = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));

  _ortWasmPaths = {
    mjs: blobURL,
    wasm: base + 'ort-wasm-simd-threaded.wasm',
  };
  return _ortWasmPaths;
}

// Склейка набранных VAD-кадров в один непрерывный PCM-буфер.
function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
