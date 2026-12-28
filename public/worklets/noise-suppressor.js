/* Orea Meet AudioWorklet Voice Isolation & Adaptive Noise Gate Processor */

class OreaNoiseSuppressorProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.intensity = 0.85; // 0.0 (off) .. 1.0 (high)
    this.prevX = [0, 0];
    this.prevY = [0, 0];
    this.noiseFloor = 0.0025;
    this.gain = 1.0;

    // 85 Hz 1st-order high-pass filter coefficient for current sampleRate
    const rc = 1.0 / (2.0 * Math.PI * 85.0);
    const dt = 1.0 / (typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000);
    this.hpAlpha = rc / (rc + dt);

    this.port.onmessage = (event) => {
      const msg = event.data || {};
      if (typeof msg.enabled === 'boolean') {
        this.enabled = msg.enabled;
      }
      if (typeof msg.intensity === 'number') {
        this.intensity = Math.max(0, Math.min(1, msg.intensity));
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const numChannels = Math.min(input.length, output.length);
    if (!this.enabled || this.intensity <= 0.02) {
      for (let ch = 0; ch < numChannels; ch++) {
        output[ch].set(input[ch]);
      }
      return true;
    }

    // Measure block RMS after high-pass rumble removal on channel 0
    const ch0 = input[0];
    const blockLen = ch0.length;
    let sumSq = 0;
    for (let i = 0; i < blockLen; i++) {
      const s = ch0[i];
      sumSq += s * s;
    }
    const blockRms = Math.sqrt(sumSq / Math.max(1, blockLen));

    // Track ambient noise floor slowly when quiet, react quickly on voice onset
    if (blockRms < this.noiseFloor * 1.4) {
      this.noiseFloor = this.noiseFloor * 0.985 + blockRms * 0.015;
    } else {
      this.noiseFloor = this.noiseFloor * 0.9992 + blockRms * 0.0008;
    }
    const boundedFloor = Math.max(0.0008, Math.min(0.025, this.noiseFloor));
    const threshold = boundedFloor * (1.5 + this.intensity * 1.8);

    // Smooth gain envelope to eliminate hard-gate pumping
    let targetGain = 1.0;
    if (blockRms < threshold) {
      const ratio = blockRms / Math.max(1e-6, threshold);
      const minGain = 1.0 - this.intensity * 0.92;
      targetGain = minGain + (1.0 - minGain) * (ratio * ratio);
    }

    const smoothing = targetGain > this.gain ? 0.35 : 0.08;
    const startGain = this.gain;
    let endGain = startGain;

    for (let ch = 0; ch < numChannels; ch++) {
      const inBuf = input[ch];
      const outBuf = output[ch];
      let px = this.prevX[ch] || 0;
      let py = this.prevY[ch] || 0;
      let g = startGain;

      for (let i = 0; i < inBuf.length; i++) {
        const x = inBuf[i];
        // High-pass filter to attenuate AC hum, fan rumble, and handling noise
        const hp = this.hpAlpha * (py + x - px);
        px = x;
        py = hp;

        g += (targetGain - g) * smoothing;
        let sample = hp * g;
        // Soft limiter to prevent digital clipping
        if (sample > 0.95) sample = 0.95 + (sample - 0.95) * 0.1;
        else if (sample < -0.95) sample = -0.95 + (sample + 0.95) * 0.1;
        outBuf[i] = Math.max(-1, Math.min(1, sample));
      }

      this.prevX[ch] = px;
      this.prevY[ch] = py;
      if (ch === 0) {
        endGain = g;
      }
    }
    this.gain = endGain;

    return true;
  }
}

registerProcessor('orea-noise-suppressor', OreaNoiseSuppressorProcessor);
