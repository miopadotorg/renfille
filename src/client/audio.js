// All sound is synthesised: effects are rendered into buffers at start-up and
// the music is generated live.
const TAU = Math.PI * 2;

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.buffers = {};
    this.musicTimer = null;
    this.ambient = null;
    // When each sound was last started.
    this.started = new Map();
  }

  // Must be called from a user gesture.
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 6;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.music = ctx.createGain();
    this.sfx.connect(this.master);
    this.music.connect(this.master);
    this.applyVolumes();
    this.render();
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.settings.volume;
    this.sfx.gain.value = this.settings.sfx;
    this.music.gain.value = this.settings.music * 0.5;
  }

  buffer(seconds, fn) {
    const rate = this.ctx.sampleRate;
    const n = Math.floor(seconds * rate);
    const b = this.ctx.createBuffer(1, n, rate);
    const d = b.getChannelData(0);
    let low = 0;
    let low2 = 0;
    let seed = 12345;
    const noise = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 1073741823.5 - 1;
    };
    // lp(x, cutoff) is a one-pole low-pass usable twice per sample.
    const lp = (x, f) => (low += (x - low) * Math.min(1, (TAU * f) / rate));
    const lp2 = (x, f) => (low2 += (x - low2) * Math.min(1, (TAU * f) / rate));
    for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, fn(i / rate, noise, lp, lp2)));
    // Short fade to avoid a click at the end.
    const tail = Math.min(n, Math.floor(rate * 0.01));
    for (let i = 0; i < tail; i++) d[n - 1 - i] *= i / tail;
    return b;
  }

  render() {
    const e = (t, k) => Math.exp(-t * k);
    const sin = (t, f) => Math.sin(TAU * f * t);
    const gun = (dur, { crack, body, thump, tone, tail, gain = 1 }) =>
      this.buffer(dur, (t, noise, lp, lp2) => {
        const n = noise();
        const snap = (n - lp(n, 1800)) * e(t, crack) * 0.9;
        const boom = lp2(n, body) * e(t, tail) * 1.7;
        const kick = Math.sin(TAU * (tone * t - tone * 2.2 * t * t)) * e(t, thump) * 0.8;
        return Math.tanh((snap + boom + kick) * 1.6) * gain * 0.85;
      });
    const B = this.buffers;
    B.harrier = gun(0.45, { crack: 45, body: 2200, thump: 24, tone: 130, tail: 14 });
    B.sparrow = gun(0.3, { crack: 60, body: 3000, thump: 34, tone: 175, tail: 22, gain: 0.85 });
    B.mauler = gun(0.75, { crack: 26, body: 1500, thump: 13, tone: 90, tail: 8 });
    B.longbow = gun(1.2, { crack: 20, body: 1200, thump: 9, tone: 75, tail: 4.5 });
    B.bulwark = gun(0.5, { crack: 38, body: 1500, thump: 18, tone: 105, tail: 12 });
    B.kite = gun(0.65, { crack: 34, body: 2000, thump: 16, tone: 115, tail: 9 });
    B.pike = gun(0.35, { crack: 55, body: 2600, thump: 28, tone: 160, tail: 20, gain: 0.8 });

    B.quiet = this.buffer(0.22, (t, noise, lp) => (lp(noise(), 1300) * 2.2 * e(t, 30) + sin(t, 110) * e(t, 40) * 0.5) * 0.7);

    const clicks = (dur, times, f = 2400) =>
      this.buffer(dur, (t, noise) => {
        let v = 0;
        for (const [at, amp] of times) {
          const u = t - at;
          if (u >= 0) v += (noise() * 0.5 + sin(u, f)) * e(u, 160) * amp;
        }
        return v * 0.45;
      });
    B.reload = clicks(1.2, [[0.18, 0.7], [0.72, 1], [0.78, 0.6], [1.05, 0.5]], 1500);
    B.shell = clicks(0.25, [[0.02, 0.8], [0.09, 0.4]], 900);
    B.dry = clicks(0.08, [[0, 0.5]], 3000);
    B.swap = clicks(0.3, [[0.02, 0.4], [0.14, 0.6]], 1100);
    B.pin = clicks(0.3, [[0, 0.6], [0.07, 0.8]], 4200);
    B.bounce = clicks(0.15, [[0, 0.8]], 760);
    B.hit = this.buffer(0.07, (t, noise) => (sin(t, 1900) * 0.5 + noise() * 0.35) * e(t, 90) * 0.8);
    B.head = this.buffer(0.35, (t) => (sin(t, 2350) + sin(t, 3520) * 0.6) * e(t, 14) * 0.35);
    B.kill = this.buffer(0.35, (t) => (sin(t, 880) * e(t, 16) + (t > 0.07 ? sin(t, 1320) * e(t - 0.07, 12) : 0)) * 0.4);
    B.hurt = this.buffer(0.22, (t, noise, lp) => (lp(noise(), 500) * 2.4 + sin(t, 90) * 0.6) * e(t, 18));
    B.explosion = this.buffer(2.4, (t, noise, lp, lp2) => {
      const n = noise();
      return Math.tanh((lp(n, 320) * 5 * e(t, 2.2) + lp2(n, 2600) * e(t, 9) + sin(t, 52 - t * 12) * e(t, 3.5)) * 1.4) * 0.95;
    });
    B.flash = this.buffer(0.4, (t, noise) => noise() * e(t, 16) * 0.9);
    B.ring = this.buffer(3, (t) => (sin(t, 3900) * 0.5 + sin(t, 4120) * 0.4) * e(t, 1.1) * 0.25);
    B.smoke = this.buffer(1.8, (t, noise, lp) => {
      const n = noise();
      return (n - lp(n, 3000)) * Math.min(1, t * 12) * e(t, 2) * 0.35;
    });
    B.step = this.buffer(0.13, (t, noise, lp) => lp(noise(), 750) * e(t, 38) * 2.2);
    B.stepMetal = this.buffer(0.18, (t, noise, lp) => (lp(noise(), 1600) + sin(t, 420) * 0.25) * e(t, 30) * 1.1);
    B.stepSnow = this.buffer(0.2, (t, noise, lp) => {
      const n = noise();
      return (n - lp(n, 1200)) * Math.min(1, t * 60) * e(t, 24) * 0.55;
    });
    B.jump = this.buffer(0.14, (t, noise, lp) => lp(noise(), 1100) * Math.sin((t / 0.14) * Math.PI) * 0.8);
    B.land = this.buffer(0.22, (t, noise, lp) => (lp(noise(), 420) * 2.6 + sin(t, 70) * 0.5) * e(t, 22));
    B.slide = this.buffer(0.6, (t, noise, lp) => lp(noise(), 1400) * Math.sin((t / 0.6) * Math.PI) * 0.7);
    B.knife = this.buffer(0.18, (t, noise, lp) => {
      const n = noise();
      return (n - lp(n, 2200)) * Math.sin((t / 0.18) * Math.PI) * 0.6;
    });
    B.whiz = this.buffer(0.18, (t, noise, lp) => {
      const n = noise();
      return (lp(n, 5000 - t * 20000) - n * 0.1) * Math.sin((t / 0.18) * Math.PI) * 0.8;
    });
    B.ui = this.buffer(0.05, (t) => sin(t, 1400) * e(t, 110) * 0.3);
    B.uiGo = this.buffer(0.2, (t) => (sin(t, 660) + (t > 0.06 ? sin(t, 990) : 0)) * e(t, 18) * 0.22);
    B.capture = this.buffer(0.7, (t) => [523, 659, 784].reduce((a, f, i) => a + (t > i * 0.09 ? sin(t, f) * e(t - i * 0.09, 6) : 0), 0) * 0.22);
    B.lost = this.buffer(0.7, (t) => [587, 466, 349].reduce((a, f, i) => a + (t > i * 0.11 ? sin(t, f) * e(t - i * 0.11, 6) : 0), 0) * 0.22);
    B.beep = this.buffer(0.14, (t) => sin(t, 760) * e(t, 20) * 0.35);
    B.go = this.buffer(0.5, (t) => (sin(t, 1140) + sin(t, 570) * 0.5) * e(t, 7) * 0.3);
    B.medal = this.buffer(0.5, (t) => (sin(t, 1047) * e(t, 10) + (t > 0.1 ? sin(t, 1568) * e(t - 0.1, 8) : 0)) * 0.25);
    B.streak = this.buffer(0.9, (t) => [392, 523, 659, 784].reduce((a, f, i) => a + (t > i * 0.08 ? (sin(t, f) + sin(t, f * 2) * 0.3) * e(t - i * 0.08, 5) : 0), 0) * 0.16);
    B.jet = this.buffer(2.2, (t, noise, lp) => lp(noise(), 500 + Math.sin((t / 2.2) * Math.PI) * 1400) * Math.sin((t / 2.2) * Math.PI) * 1.2);
  }

  setListener(pos, yaw, pitch) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const cp = Math.cos(pitch);
    const f = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
    const u = [Math.sin(yaw) * Math.sin(pitch), cp, Math.cos(yaw) * Math.sin(pitch)];
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(f[0], t);
      l.forwardY.setValueAtTime(f[1], t);
      l.forwardZ.setValueAtTime(f[2], t);
      l.upX.setValueAtTime(u[0], t);
      l.upY.setValueAtTime(u[1], t);
      l.upZ.setValueAtTime(u[2], t);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(...f, ...u);
    }
    this.listenerPos = pos;
  }

  // opts: {at, volume, rate, muffled, delay}
  play(name, { at = null, volume = 1, rate = 1, muffled = false, delay = 0 } = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.buffers[name] || ctx.state !== 'running') return;
    const far = at && this.listenerPos ? Math.hypot(at.x - this.listenerPos.x, at.z - this.listenerPos.z) : 0;
    // In a big battle the distant racket is thinned out before the near, and
    // a sound just started is not started again on top of itself.
    const voices = this.voices || 0;
    if (at) {
      if (far > 130 || (voices > 10 && far > 18) || voices > 24) return;
      const last = this.started.get(name);
      if (far > 6 && last !== undefined && ctx.currentTime - last < 0.035) return;
      this.started.set(name, ctx.currentTime);
    }
    const src = ctx.createBufferSource();
    this.voices = (this.voices || 0) + 1;
    src.onended = () => this.voices--;
    src.buffer = this.buffers[name];
    src.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
    const gain = ctx.createGain();
    gain.gain.value = volume;
    let node = src.connect(gain);
    if (at) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const d = this.listenerPos ? Math.hypot(at.x - this.listenerPos.x, at.z - this.listenerPos.z) : 0;
      lp.frequency.value = muffled ? 700 : Math.max(1200, 18000 - d * 320);
      if (muffled) gain.gain.value = volume * 0.6;
      const p = ctx.createPanner();
      // The costly headphone filter is kept for what is close.
      p.panningModel = this.settings.hrtf && far < 14 && voices < 10 ? 'HRTF' : 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = 4;
      p.rolloffFactor = 0.9;
      if (p.positionX) {
        p.positionX.value = at.x;
        p.positionY.value = at.y;
        p.positionZ.value = at.z;
      } else p.setPosition(at.x, at.y, at.z);
      node = node.connect(lp).connect(p);
    }
    node.connect(this.sfx);
    src.start(ctx.currentTime + delay);
  }

  say(text) {
    if (!this.settings.announcer || !window.speechSynthesis || this.settings.volume <= 0) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.08;
    u.pitch = 0.8;
    u.volume = Math.min(1, this.settings.volume * this.settings.sfx * 1.2);
    u.lang = 'en-US';
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  startAmbient(theme) {
    this.stopAmbient();
    const ctx = this.ctx;
    if (!ctx) return;
    const len = ctx.sampleRate * 4;
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    let v = 0;
    for (let i = 0; i < len; i++) {
      v = v * 0.985 + (Math.random() * 2 - 1) * 0.08;
      d[i] = v * (0.7 + 0.3 * Math.sin((i / len) * TAU * 2));
    }
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = theme.snowfall ? 900 : 380;
    const g = ctx.createGain();
    g.gain.value = theme.snowfall ? 0.14 : 0.09;
    src.connect(f).connect(g).connect(this.sfx);
    src.start();
    this.ambient = src;
  }

  stopAmbient() {
    this.ambient?.stop();
    this.ambient = null;
  }

  // A slow minor-key loop: pad chords, a pulsing bass and sparse percussion.
  startMusic() {
    const ctx = this.ctx;
    if (!ctx || this.musicTimer) return;
    const beat = 60 / 92;
    const chords = [
      [57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59],
      [57, 60, 64], [50, 53, 57], [53, 57, 60], [52, 56, 59],
    ];
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);
    const tone = (type, freq, at, dur, vol, attack = 0.02, cutoff = 2000) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(vol, at + attack);
      g.gain.setTargetAtTime(0, at + dur * 0.6, dur * 0.18);
      o.connect(f).connect(g).connect(this.music);
      o.start(at);
      o.stop(at + dur * 1.4);
    };
    let bar = 0;
    let next = ctx.currentTime + 0.1;
    const schedule = () => {
      while (next < ctx.currentTime + 0.6) {
        const chord = chords[bar % chords.length];
        for (const n of chord) {
          tone('sawtooth', hz(n), next, beat * 4, 0.05, 0.7, 700);
          tone('sawtooth', hz(n) * 1.006, next, beat * 4, 0.04, 0.9, 700);
        }
        for (let i = 0; i < 8; i++) tone('square', hz(chord[0] - 24), next + i * beat * 0.5, beat * 0.38, i % 2 ? 0.045 : 0.08, 0.01, 260);
        for (let i = 0; i < 4; i++) {
          tone('sine', i % 2 ? 180 : 58, next + i * beat, 0.16, i % 2 ? 0.07 : 0.24, 0.003);
          tone('triangle', 5200 + i * 130, next + (i + 0.5) * beat, 0.04, 0.012, 0.002, 9000);
        }
        if (bar % 2) {
          [chord[2], chord[1], chord[2], chord[0]].forEach((n, i) => tone('triangle', hz(n + 12), next + i * beat, beat * 0.9, 0.06, 0.03, 2400));
        }
        next += beat * 4;
        bar++;
      }
    };
    schedule();
    this.musicTimer = setInterval(schedule, 200);
  }

  stopMusic() {
    if (!this.musicTimer) return;
    clearInterval(this.musicTimer);
    this.musicTimer = null;
    const g = this.music.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setValueAtTime(g.value, this.ctx.currentTime);
    g.linearRampToValueAtTime(0, this.ctx.currentTime + 0.4);
    // Disconnect the old bus so queued notes die with it.
    const old = this.music;
    this.music = this.ctx.createGain();
    this.music.connect(this.master);
    this.music.gain.value = this.settings.music * 0.5;
    setTimeout(() => old.disconnect(), 600);
  }
}
