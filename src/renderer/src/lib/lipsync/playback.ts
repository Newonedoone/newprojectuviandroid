import type { LipBlock } from '../../../../preload/lipsync';
import type { SpeechPosition } from '../../../../preload/speech-audio';

// Исходная линейная интерполяция SpeechTrack::at на сетке 50 Гц.
export class LipPlayback {
  block: LipBlock | null = null;
  private weights = new Float32Array(5);

  read(time: SpeechPosition | null): Float32Array | null {
    if (!time || !time.running || time.position < 0 || time.position >= time.duration)
      return this.weights.fill(0);
    const b = this.block;
    if (
      !b ||
      b.turnId !== time.turnId ||
      b.playEpoch !== time.playEpoch ||
      b.segment !== time.segment
    )
      return null;
    const t = time.position * 50 - b.first;
    const index = Math.floor(t);
    const start = index * 5;
    if (start < 0 || start >= b.weights.length) return null;
    for (let k = 0; k < 5; k++) {
      const a = b.weights[start + k];
      // На стыке порций удерживаем последнюю точку. В конце сегмента main досылает нулевую.
      const next = b.weights[start + k + 5] ?? a;
      this.weights[k] = a + (next - a) * (t - index);
    }
    return this.weights;
  }
}
