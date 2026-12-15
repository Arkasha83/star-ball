// Synthesised sound effects (Web Audio): no sample files. Started on the first key or tap.

import type { GameEvent } from '../engine/Machine';

export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 0.5;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0, delay = 0): void {
    const { ctx, master } = this;
    if (!ctx || !master || this.muted) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(dur: number, vol: number, freq: number, delay = 0): void {
    const { ctx, master, noise } = this;
    if (!ctx || !master || !noise || this.muted) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  play(e: GameEvent): void {
    switch (e.kind) {
      case 'flip': this.hiss(0.06, 0.5, 900); this.tone(90, 0.06, 'square', 0.12, 0.6); break;
      case 'bumper': this.tone(520 + Math.random() * 60, 0.12, 'square', 0.18, 1.6); break;
      case 'sling': this.hiss(0.05, 0.4, 2400); this.tone(300, 0.06, 'triangle', 0.15, 1.4); break;
      case 'target': this.tone(660, 0.08, 'square', 0.16); this.tone(990, 0.12, 'square', 0.14, 1, 0.07); break;
      case 'rollover': this.tone(e.name === 'hyper' ? 1300 : 1700, 0.05, 'sine', 0.14); break;
      case 'launch': this.hiss(0.3, 0.5, 600); this.tone(120, 0.3, 'sawtooth', 0.12, 3); break;
      case 'saucer': this.tone(880, 0.5, 'triangle', 0.2, 0.25); this.tone(1320, 0.15, 'sine', 0.1, 1, 0.1); break;
      case 'eject': this.hiss(0.08, 0.5, 700); break;
      case 'hole': this.tone(220, 1.2, 'sawtooth', 0.14, 0.2); this.tone(110, 1.4, 'sine', 0.2, 0.3); break;
      case 'multiball':
      case 'jackpot':
      case 'mission':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.18, 'square', 0.13, 1, i * 0.09));
        break;
      case 'save': [392, 523, 659].forEach((f, i) => this.tone(f, 0.15, 'triangle', 0.16, 1, i * 0.07)); break;
      case 'repairReady': this.tone(784, 0.2, 'triangle', 0.15, 1.5); break;
      case 'drain': this.tone(400, 0.8, 'triangle', 0.18, 0.25); break;
      case 'gameOver': [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.16, 1, i * 0.22)); break;
      case 'nudge': this.hiss(0.1, 0.6, 300); break;
      case 'wall': if (e.speed > 400) this.hiss(0.03, Math.min(0.3, e.speed / 4000), 1600); break;
      case 'ball': this.tone(2200, 0.04, 'sine', 0.08); break;
      default: break;
    }
  }
}
