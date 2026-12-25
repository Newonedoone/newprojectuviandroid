import type { SpeechPosition } from '../../../../preload/speech-audio';
import { LegMotion, type LegPose, LegState, STEP_LOOKAHEAD } from './leg-motion';
import type { PoseSample } from './poses';

export type Conversation = 'idle' | 'busy' | 'listening';

// Часы устройства задают номер позы. При 8/24 FPS проходим пропущенные
// отсчёты, при 60/120 FPS интерполируем две соседние цели до решения IK.
export class LegPlayback {
  private segment?: SpeechPosition;
  private frame = -1;
  // Непрерывная очередь только текущего сегмента. Позу читаем один раз.
  private upcoming: LegPose[] = [];
  private fraction = 1;
  private previous = new LegState();
  private motion: LegMotion;
  readonly state = new LegState();

  constructor(scale: number, maxNarrowing = 0) {
    this.motion = new LegMotion(scale, maxNarrowing);
  }

  private tick(pose: LegPose | undefined, idle: boolean): void {
    this.previous.copy(this.motion);
    this.motion.advance(pose, idle, this.upcoming);
  }

  advance(
    time: SpeechPosition | null,
    dt: number,
    legAt: PoseSample['legAt'],
    conversation: Conversation,
  ): void {
    const old = this.segment;
    const connected =
      old &&
      time &&
      time.position >= 0 &&
      old.turnId === time.turnId &&
      old.playEpoch === time.playEpoch &&
      old.segment === time.segment;
    const playing = time && time.position >= 0 && time.position < time.duration;
    if (time?.running && (playing || connected) && legAt && conversation !== 'listening') {
      const cursor = time.position * 30;
      const last = Math.ceil(time.duration * 30 - 1e-8) - 1;
      const frame = Math.min(Math.ceil(cursor - 1e-8), last);
      if (!connected || frame - this.frame > 7) {
        this.upcoming.length = 0;
        this.motion.interrupt();
        // При позднем подключении не воспроизводим прошедшую часть фразы.
        this.frame = !old && frame <= 6 ? -1 : Math.floor(cursor) - 1;
        this.fraction = 0;
      }
      while (this.frame < frame) {
        // Смотрим только до первого пропуска и в пределах уже
        // запланированного звука, без 22 кадров выхода жестов.
        const start = this.frame + 1;
        const limit = Math.min(start + STEP_LOOKAHEAD, last);
        for (let i = start + this.upcoming.length; i <= limit; i++) {
          const next = legAt(i);
          if (!next) break;
          this.upcoming.push(next);
        }
        const pose = this.upcoming.shift();
        // Если граница следующей порции ещё впереди, удерживаем последний
        // отсчёт. Настоящий разрыв обрабатывает общий приёмник BodyPlayback.
        if (!pose && start > cursor) break;
        if (!pose) this.motion.interrupt();
        this.tick(pose, false);
        this.frame++;
        this.fraction = 0;
      }
      if (playing) {
        this.segment = time;
        // Удалённые часы при очередной коррекции могут слегка отстать.
        this.fraction = Math.min(1, Math.max(this.fraction, 1 + cursor - this.frame));
        this.state.between(this.previous, this.motion, this.fraction);
        return;
      }
      // Звук закончился между двумя кадрами экрана. Отсчитываем остаток
      // с последней позы сети, чтобы не задержать посадку на быстрых экранах.
      this.fraction = Math.max(1, 1 + cursor - this.frame);
    } else {
      // При Stop метки уже нет. Последний кадр экрана мог оказаться
      // позже последней доступной позы, в том числе при обрезке аудио.
      if (old) this.fraction = Math.max(this.fraction, 1 + old.position * 30 - this.frame);
      this.fraction += dt * 30;
    }
    if (this.segment || conversation === 'listening') {
      this.upcoming.length = 0;
      this.motion.interrupt();
      this.segment = undefined;
    }
    // Stop, пауза, потеря блока и голос пользователя. Посадка продолжается
    // даже без звуковых меток, возврат стопы разрешён только в тишине.
    this.fraction = Math.min(this.fraction, 1 + 0.25 * 30);
    while (this.fraction > 1 + 1e-8) {
      this.tick(undefined, conversation === 'idle');
      this.fraction -= 1;
    }
    this.state.between(this.previous, this.motion, this.fraction);
  }
}
