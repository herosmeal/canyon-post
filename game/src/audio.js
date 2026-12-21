// All sound is synthesized with WebAudio: a puttering radial engine, wind
// over the wings, ring chimes, thumps and a little success arpeggio.
// Nothing is loaded from disk or network.
export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, pitch follows throttle.
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 420;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.eng1 = ctx.createOscillator(); this.eng1.type = 'sawtooth';
    this.eng2 = ctx.createOscillator(); this.eng2.type = 'square';
    this.eng1.connect(this.engFilter); this.eng2.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    this.eng1.start(); this.eng2.start();

    // Wind: looping filtered noise, gain follows airspeed.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; data[i] = last * 3.2; }
    this.windSrc = ctx.createBufferSource(); this.windSrc.buffer = buf; this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 700; this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    this.windSrc.connect(this.windFilter); this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSrc.start();
  }

  setEngine(rpm01, speed01, running) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 46 + rpm01 * 74;
    this.eng1.frequency.setTargetAtTime(f, t, 0.08);
    this.eng2.frequency.setTargetAtTime(f * 1.5 + 2, t, 0.08);
    this.engFilter.frequency.setTargetAtTime(300 + rpm01 * 900, t, 0.1);
    this.engGain.gain.setTargetAtTime(running && !this.muted ? 0.10 + rpm01 * 0.10 : 0, t, 0.12);
    this.windGain.gain.setTargetAtTime(this.muted ? 0 : speed01 * 0.16, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(450 + speed01 * 900, t, 0.2);
  }

  tone(freq, dur, type = 'sine', vol = 0.18, delay = 0, slideTo = null) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  click() { this.tone(880, 0.07, 'triangle', 0.10); }
  ring(combo = 0) {
    const base = 660 * Math.pow(1.059, Math.min(combo, 8));
    this.tone(base, 0.35, 'sine', 0.20);
    this.tone(base * 1.5, 0.45, 'sine', 0.14, 0.07);
  }
  miss() { this.tone(220, 0.3, 'triangle', 0.12, 0, 160); }
  thud(hard = false) {
    this.tone(hard ? 60 : 85, hard ? 0.6 : 0.3, 'sine', hard ? 0.4 : 0.22, 0, 38);
    if (hard) this.tone(140, 0.5, 'sawtooth', 0.10, 0, 50);
  }
  stall() { this.tone(1180, 0.12, 'square', 0.05); }
  success() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.16, i * 0.13)); }
  fail() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.14, i * 0.18)); }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
