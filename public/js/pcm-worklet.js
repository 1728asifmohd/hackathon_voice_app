// Sends raw microphone samples to the page, downsampled to 16 kHz, with the loudness of each block.
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / 16000; this.acc = 0; this.n = 0; this.pos = 0; this.out = new Int16Array(1600); this.k = 0; this.sq = 0; }
  process([input]) {
    const ch = input[0];
    if (!ch) return true;
    for (const v of ch) {
      this.acc += v; this.n++; this.pos++;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const s = Math.max(-1, Math.min(1, this.acc / this.n));
        this.acc = 0; this.n = 0;
        this.sq += s * s;
        this.out[this.k++] = s * 32767;
        if (this.k === 1600) {
          this.port.postMessage({ pcm: this.out, rms: Math.sqrt(this.sq / 1600) });
          this.out = new Int16Array(1600); this.k = 0; this.sq = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
