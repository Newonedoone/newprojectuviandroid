// Потоковый пересчёт моно для потребителя (24 кГц у тела, 8 кГц у формант).
// Интегрируем по площади выходного отсчёта. Фаза — целая доля, поэтому
// деление на произвольные сетевые порции не накапливает ошибку округления.
export class SpeechSamples {
  private phase = 0;
  private area = 0;
  private rate = 0;

  constructor(readonly target: 8000 | 24000) {}

  push(input: Float32Array, rate: number): Float32Array {
    if (this.rate && rate !== this.rate) {
      this.phase = Math.round((this.phase * rate) / this.rate);
      this.area *= rate / this.rate;
    }
    this.rate = rate;
    if (rate === this.target && !this.phase) return input;
    const out = new Float32Array(Math.floor((input.length * this.target + this.phase) / rate));
    let offset = 0;
    for (const sample of input) {
      let left = this.target;
      while (left > 0) {
        const take = Math.min(left, rate - this.phase);
        this.area += sample * take;
        this.phase += take;
        left -= take;
        if (this.phase === rate) {
          out[offset++] = this.area / rate;
          this.area = this.phase = 0;
        }
      }
    }
    return out;
  }

  // Досылать только в конце непрерывного сегмента.
  finish(): Float32Array {
    const tail = this.phase ? Float32Array.of(this.area / this.phase) : new Float32Array();
    this.area = this.phase = this.rate = 0;
    return tail;
  }
}
