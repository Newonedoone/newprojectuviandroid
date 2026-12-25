import { type Camera, type Object3D, Quaternion, Vector3 } from 'three';
import type { SeatProbe } from '../../../../preload/avatar-interaction';
import type { AvatarInteractionLayer } from '../avatar-engine';
import { smooth } from '../gestures/retarget';
import { type Humanoid, type Joint, Rig } from '../gestures/rig';
import { FullBodyFrame } from '../gestures/weight-shift';
import { CarryPose } from './carry';
import { FOOT_LIFT, FootPull } from './foot';
import { HandPull } from './hand';
import { SeatPose } from './seat';
import type { LimbAnchor, ScreenPoint } from './target';

type Mode = 'carry' | 'hand' | 'foot' | 'seat';
const TRANSITION = {
  carry: { enter: 0.28, exit: 0.36 },
  hand: { enter: 0.15, exit: 0.28 },
  foot: { enter: FOOT_LIFT, exit: 0.48 },
  seat: { enter: 0.46, exit: 0.42 },
};

export class InteractionLayer implements AvatarInteractionLayer {
  private rig: Rig;
  private carry: CarryPose;
  private hand: HandPull;
  private foot?: FootPull;
  private frame?: FullBodyFrame;
  private canCarryAndSit = false;
  private seat?: SeatPose;
  private probe: SeatProbe | null = null;
  private mode?: Mode;
  private returning = false;
  private elapsed = 0;
  private saved = false;
  private wholeBody = false;
  private fromHips = new Vector3();
  private from: { joint: Joint; rotation: Quaternion; upper: boolean }[];

  constructor(
    human: Humanoid,
    model: Object3D,
    private reportSeat?: (point: SeatProbe | null) => void,
  ) {
    this.rig = new Rig(human);
    this.carry = new CarryPose(this.rig);
    this.hand = new HandPull(this.rig, human, model);
    this.foot = FootPull.create(this.rig, human, model);
    if (this.foot) {
      this.frame = new FullBodyFrame(this.rig, this.foot.bounds);
      if (reportSeat) this.seat = new SeatPose(this.rig, human, this.foot.bounds, this.hand.torso);
    }
    this.from = this.rig.joints.map((joint) => {
      let parent: Joint | undefined = joint;
      while (parent && parent !== this.rig.spine) parent = parent.parent;
      return { joint, rotation: new Quaternion(), upper: !!parent };
    });
  }

  get active(): boolean {
    return !!this.mode;
  }

  get blocksSteps(): boolean {
    return this.wholeBody;
  }

  owns(node: Object3D): boolean {
    return this.rig.joints.some((joint) => joint.node === node);
  }

  // Снимок видимой позы нужен и при повторном захвате посреди возврата.
  // В rig.save() хранится другая поза — база под этим слоем.
  private transition(mode: Mode, returning: boolean): void {
    // Быстро отпущенная после переноса кисть всё ещё может застать ноги
    // в воздухе. Доводим их переход до конца даже при смене направления.
    this.wholeBody ||= mode !== 'hand';
    this.mode = mode;
    this.returning = returning;
    this.elapsed = 0;
    this.fromHips.copy(this.rig.hips.node.position);
    for (const { joint, rotation } of this.from) rotation.copy(joint.node.quaternion);
  }

  move(dx: number): void {
    if (!this.canCarryAndSit) return;
    if (this.mode !== 'carry' || this.returning) this.transition('carry', false);
    this.carry.move(dx);
  }

  get seated(): boolean {
    return this.mode === 'seat' && !this.returning;
  }

  get seatSettled(): boolean {
    return this.seated && this.elapsed >= TRANSITION.seat.enter;
  }

  // Снимаем привязку один раз. Следующий кадр снова передаст обычную
  // проекцию для новой попытки посадки после переноса.
  leaveScreenEdge(): void {
    if (!this.seatSettled) return;
    this.release();
    this.probe = null;
    this.reportSeat?.(null);
  }

  // Проверяем нейтральную позу, чтобы раскачивание не прерывало перенос.
  // Кадрирование нужно и на платформах без посадки на край окна.
  updateFraming(
    camera: Camera,
    width: number,
    height: number,
    explicit: boolean,
  ): SeatProbe | null {
    this.canCarryAndSit = !explicit && !!this.frame?.fits(camera);
    if (!this.canCarryAndSit && this.mode === 'carry') this.release();

    if (!this.seat) return null;
    const point = this.canCarryAndSit ? this.seat.probe(camera, width, height) : null;
    if (
      point?.x !== this.probe?.x ||
      point?.y !== this.probe?.y ||
      point?.above !== this.probe?.above
    ) {
      this.probe = point;
      if (!point && this.seated) this.release();
      this.reportSeat?.(point);
    }
    return this.probe;
  }

  sit(): void {
    if (!this.probe || this.seated) return;
    this.carry.reset();
    this.transition('seat', false);
  }

  /** true только в момент подтверждения захвата. Дальше можно вернуть
   * указатель к точке нажатия, не отпуская руку. */
  pull(anchor: LimbAnchor, point: ScreenPoint): boolean {
    if (anchor.name.endsWith('Foot')) {
      if (!this.foot) return false;
      if (this.foot.anchor === anchor) {
        this.foot.move(point);
        return false;
      }
      if (!anchor.dragged(point)) return false;
      this.foot.start(anchor, point);
      this.transition('foot', false);
      return true;
    }
    if (this.hand.anchor === anchor) {
      this.hand.move(point);
      return false;
    }
    if (!anchor.dragged(point) || !this.hand.start(anchor, point)) return false;
    this.transition('hand', false);
    return true;
  }

  release(): void {
    if (!this.mode || this.returning) return;
    if (this.mode === 'foot') this.foot?.release(this.elapsed);
    this.transition(this.mode, true);
    this.hand.reset();
    this.carry.reset();
  }

  restore(): void {
    if (this.saved) this.rig.restore();
    this.saved = false;
  }

  reset(): void {
    this.restore();
    this.mode = undefined;
    this.wholeBody = false;
    this.foot?.reset();
    this.carry.reset();
    this.hand.reset();
  }

  apply(dt: number, camera: Camera, gestureWeight = 0): void {
    if (!this.mode) return;
    this.elapsed += dt;
    const foot = this.mode === 'foot';
    const duration = TRANSITION[this.mode][this.returning ? 'exit' : 'enter'];
    if (this.returning && this.elapsed >= duration) {
      this.reset();
      return;
    }
    const rig = this.rig;
    rig.save();
    this.saved = true;
    if (foot) {
      this.foot?.apply(
        dt,
        camera,
        this.elapsed,
        this.returning ? this.elapsed / duration : undefined,
      );
      rig.write();
    } else if (!this.returning) {
      if (this.mode === 'carry') this.carry.apply(dt, camera);
      else if (this.mode === 'seat') this.seat?.apply(this.elapsed, gestureWeight);
      else this.hand.apply(dt, camera);
      rig.write();
    }

    // Конечная поза для выхода заново рассчитывается каждый кадр. Перехват
    // кисти не должен замораживать шаг или возвращать таз в прошлый кадр.
    const t = smooth(this.elapsed / duration);
    if (t < 1) {
      // При балансе переход рассчитывается по целям IK. Примесь старых
      // углов ног после решения сдвинула бы опору с пола.
      const blendLegs = this.wholeBody && !foot;
      if (blendLegs) rig.hips.node.position.lerp(this.fromHips, 1 - t);
      for (const { joint, rotation, upper } of this.from) {
        if (upper || blendLegs) joint.node.quaternion.slerp(rotation, 1 - t);
      }
    } else if (this.mode === 'hand') this.wholeBody = false;
  }
}
