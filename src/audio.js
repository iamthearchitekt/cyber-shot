/**
 * Synthesized early-2000s digital camera SFX via Web Audio API.
 * Zero external audio files needed — authentic piezo beeps, leaf shutter,
 * zoom servo micro-whir, and tactile dial clicks.
 */

class DigicamAudio {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  _ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
  }

  /** Classic Y2K piezo double-beep autofocus lock */
  playFocusBeep() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [0, 0.068].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(2760, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.055, now + offset + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.045);

      // Piezo bandpass filter
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2800;
      filter.Q.value = 3.5;

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.05);
    });
  }

  /** Mechanical point-and-shoot leaf shutter + optional Xenon flash pop */
  playShutter(withFlash = false) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Crisp filtered noise burst (leaf shutter blades)
    const bufferSize = Math.floor(ctx.sampleRate * 0.09);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.exp(-i / (ctx.sampleRate * 0.016));
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);

    // 2. Secondary mechanical click (blade close 38ms later)
    const osc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now + 0.036);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.068);
    clickGain.gain.setValueAtTime(0.16, now + 0.036);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
    osc.connect(clickGain);
    clickGain.connect(ctx.destination);
    osc.start(now + 0.036);
    osc.stop(now + 0.075);

    // 3. Tiny Xenon flash discharge whine/recharge if flash fired
    if (withFlash) {
      const whine = ctx.createOscillator();
      const wGain = ctx.createGain();
      whine.type = 'sine';
      whine.frequency.setValueAtTime(1400, now + 0.08);
      whine.frequency.exponentialRampToValueAtTime(5600, now + 0.55);
      wGain.gain.setValueAtTime(0.001, now + 0.08);
      wGain.gain.linearRampToValueAtTime(0.016, now + 0.16);
      wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
      whine.connect(wGain);
      wGain.connect(ctx.destination);
      whine.start(now + 0.08);
      whine.stop(now + 0.6);
    }
  }

  /** Tactile micro-switch button beep */
  playButtonClick(pitch = 1850) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.72, now + 0.025);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  /** Tiny motorized zoom servo step */
  playZoomStep(zoomIn = true) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const startFreq = zoomIn ? 260 : 340;
    const endFreq = zoomIn ? 360 : 240;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.linearRampToValueAtTime(endFreq, now + 0.065);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;

    gain.gain.setValueAtTime(0.028, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }
}

export const digicamAudio = new DigicamAudio();

/**
 * Real-time Web Audio API Era Audio Degradation Processor for <video> playback.
 * Mirrors the exact ffmpeg export chains so users hear authentic 2002 Digicam 11kHz
 * grit, MiniDV/NightShot Handycam AGC pumping, or 1999 Hi8 tape hiss/hum LIVE.
 */
export class EraAudioProcessor {
  constructor() {
    this.ctx = null;
    this.source = null;
    this.videoEl = null;
    this.mode = 'original';
    this.crunch = 0.5; // 0..1 (0.5 = balanced authentic baseline, 1.0 = heavy distortion/AGC)
    this.activeNodes = [];
    this.noiseNode = null;
    this.humOsc = null;
    this.noiseGain = null;
    this.humGain = null;
    this.recordDest = null;
  }

  /**
   * Returns a MediaStream tapping the live processed audio output so
   * phone/browser MediaRecorder exports capture the exact degraded era audio.
   */
  getCaptureStream() {
    if (!this._ensureGraph()) return null;
    if (!this.recordDest && this.ctx.createMediaStreamDestination) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.setMode(this.mode);
    }
    return this.recordDest ? this.recordDest.stream : null;
  }

  _connectOutput(node) {
    node.connect(this.ctx.destination);
    if (this.recordDest) {
      node.connect(this.recordDest);
    }
  }

  setCrunch(val) {
    const next = Math.max(0, Math.min(1, Number(val)));
    if (Math.abs(next - this.crunch) < 0.005) return;
    this.crunch = next;
    if (this.ctx && this.mode !== 'original' && this.mode !== 'mute') {
      this.setMode(this.mode);
    }
  }

  attach(videoElement) {
    if (this.videoEl === videoElement) return;
    this.videoEl = videoElement;
  }

  _ensureGraph() {
    if (!this.videoEl) return false;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();
      this.source = this.ctx.createMediaElementSource(this.videoEl);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  _teardownChain() {
    if (this.source) {
      try { this.source.disconnect(); } catch {}
    }
    this.activeNodes.forEach((n) => {
      try { n.disconnect(); } catch {}
    });
    this.activeNodes = [];

    if (this.noiseNode) {
      try { this.noiseNode.stop(); this.noiseNode.disconnect(); } catch {}
      this.noiseNode = null;
    }
    if (this.humOsc) {
      try { this.humOsc.stop(); this.humOsc.disconnect(); } catch {}
      this.humOsc = null;
    }
    if (this.noiseGain) {
      try { this.noiseGain.disconnect(); } catch {}
      this.noiseGain = null;
    }
    if (this.humGain) {
      try { this.humGain.disconnect(); } catch {}
      this.humGain = null;
    }
  }

  _makeQuantizeCurve(levels = 24, drive = 1.6) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      const driven = Math.max(-1, Math.min(1, x * drive));
      curve[i] = Math.round(driven * levels) / levels;
    }
    return curve;
  }

  _makeTapeSatCurve(drive = 1.9) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  _startAmbientFloor(hissLevel, humLevel) {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Pink-ish preamp/tape hiss
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.18) * 0.45;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = hissLevel;
    src.connect(g);
    src.start();
    this.noiseNode = src;
    this.noiseGain = g;

    if (humLevel > 0) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 60;
      const hg = ctx.createGain();
      hg.gain.value = humLevel;
      osc.connect(hg);
      osc.start();
      this.humOsc = osc;
      this.humGain = hg;
    }
  }

  setPlaying(isPlaying) {
    if (!this.noiseGain && !this.humGain) return;
    const mul = isPlaying ? 1 : 0;
    const cScale = 0.4 + this.crunch * 1.4;
    if (this.noiseGain) {
      this.noiseGain.gain.value = (this.mode === 'hi8tape' ? 0.014 : 0.008) * cScale * mul;
    }
    if (this.humGain) {
      this.humGain.gain.value = (this.mode === 'hi8tape' ? 0.006 : 0) * cScale * mul;
    }
  }

  setMode(mode) {
    this.mode = mode;
    if (!this.videoEl) return;

    if (mode === 'mute') {
      this.videoEl.muted = true;
      if (this.ctx) {
        this._teardownChain();
        const zero = this.ctx.createGain();
        zero.gain.value = 0;
        this.source.connect(zero);
        zero.connect(this.ctx.destination);
        this.activeNodes.push(zero);
      }
      return;
    }

    this.videoEl.muted = false;

    // Only initialize AudioContext once user switches into a degraded mode or plays
    if (!this.ctx && mode === 'original') return;
    if (!this._ensureGraph()) return;

    this._teardownChain();
    const ctx = this.ctx;

    if (mode === 'original') {
      this._connectOutput(this.source);
      return;
    }

    const isPlaying = !this.videoEl.paused;
    const c = this.crunch;
    const cScale = 0.4 + c * 1.4;

    if (mode === 'digicam02') {
      // 2002 Cyber-shot 11kHz MPEG Movie: narrow plastic-body bandpass + scalable 8-bit crunch
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 240 + c * 140;

      const body = ctx.createBiquadFilter();
      body.type = 'peaking'; body.frequency.value = 1850; body.Q.value = 1.4; body.gain.value = 3 + c * 5.5;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 5100 - c * 2100;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18 - c * 18;
      comp.ratio.value = 4 + c * 10;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;

      const levels = Math.max(5, Math.round(28 - c * 21));
      const drive = 1.15 + c * 2.1;
      const crusher = ctx.createWaveShaper();
      crusher.curve = this._makeQuantizeCurve(levels, drive);

      const outGain = ctx.createGain();
      outGain.gain.value = 1.15 + c * 0.25;

      this.source.connect(hp);
      hp.connect(body);
      body.connect(lp);
      lp.connect(comp);
      comp.connect(crusher);
      crusher.connect(outGain);
      this._connectOutput(outGain);
      this.activeNodes.push(hp, body, lp, comp, crusher, outGain);
    } else if (mode === 'handycam') {
      // MiniDV / NightShot Handycam: electret mic + preamp hiss pumped by scalable AGC
      const mixer = ctx.createGain();
      mixer.gain.value = 1.0;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 220;

      const peak = ctx.createBiquadFilter();
      peak.type = 'peaking'; peak.frequency.value = 2100; peak.Q.value = 1.2; peak.gain.value = 2.5 + c * 3.5;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 6800 - c * 1600;

      const agc = ctx.createDynamicsCompressor();
      agc.threshold.value = -24 - c * 22;
      agc.ratio.value = 6 + c * 14;
      agc.attack.value = 0.003;
      agc.release.value = 0.24;

      const sat = ctx.createWaveShaper();
      sat.curve = this._makeTapeSatCurve(1.05 + c * 1.9);

      const outGain = ctx.createGain();
      outGain.gain.value = 1.3 + c * 0.35;

      this._startAmbientFloor(isPlaying ? 0.008 * cScale : 0, 0);
      this.source.connect(mixer);
      this.noiseGain.connect(mixer);
      mixer.connect(hp);
      hp.connect(peak);
      peak.connect(lp);
      lp.connect(agc);
      agc.connect(sat);
      sat.connect(outGain);
      this._connectOutput(outGain);
      this.activeNodes.push(mixer, hp, peak, lp, agc, sat, outGain);
    } else if (mode === 'hi8tape') {
      // 1999 Blair Witch RCA Hi8 / VHS Tape: hiss + 60Hz hum + hard AGC + scalable tape saturation
      const mixer = ctx.createGain();
      mixer.gain.value = 1.0;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 180;

      const boxy = ctx.createBiquadFilter();
      boxy.type = 'peaking'; boxy.frequency.value = 1400; boxy.Q.value = 1.1; boxy.gain.value = 3 + c * 4.5;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 5400 - c * 1600;

      const agc = ctx.createDynamicsCompressor();
      agc.threshold.value = -26 - c * 22;
      agc.ratio.value = 8 + c * 12;
      agc.attack.value = 0.003;
      agc.release.value = 0.22;

      const sat = ctx.createWaveShaper();
      sat.curve = this._makeTapeSatCurve(1.3 + c * 3.1);

      const outGain = ctx.createGain();
      outGain.gain.value = 1.3 + c * 0.35;

      this._startAmbientFloor(isPlaying ? 0.014 * cScale : 0, isPlaying ? 0.006 * cScale : 0);
      this.source.connect(mixer);
      this.noiseGain.connect(mixer);
      this.humGain.connect(mixer);
      mixer.connect(hp);
      hp.connect(boxy);
      boxy.connect(lp);
      lp.connect(agc);
      agc.connect(sat);
      sat.connect(outGain);
      this._connectOutput(outGain);
      this.activeNodes.push(mixer, hp, boxy, lp, agc, sat, outGain);
    }
  }
}

export const eraAudioProcessor = new EraAudioProcessor();

/**
 * Real-time degraded microphone stream builder for mobile / browser live recording
 * (bakes DIGICAM '02 / HANDYCAM AGC / HI8 TAPE '99 directly into MediaRecorder
 * without requiring desktop ffmpeg).
 */
export function buildDegradedMicStream(rawMicStream, mode = 'handycam', crunch = 0.5) {
  if (!rawMicStream || mode === 'original' || mode === 'mute') {
    return { stream: rawMicStream, cleanup: () => {} };
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return { stream: rawMicStream, cleanup: () => {} };

  const ctx = new AudioCtx();
  const src = ctx.createMediaStreamSource(rawMicStream);
  const dest = ctx.createMediaStreamDestination();
  const c = Math.max(0, Math.min(1, Number(crunch) || 0.5));
  const cScale = 0.4 + c * 1.4;
  const stops = [];

  const makeQuantize = (levels, drive) => {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      const d = Math.max(-1, Math.min(1, x * drive));
      curve[i] = Math.round(d * levels) / levels;
    }
    return curve;
  };
  const makeSat = (drive) => {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  };
  const makeHiss = (amp) => {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      data[i] = (b0 + b1 + b2 + w * 0.18) * 0.45;
    }
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = buf;
    nSrc.loop = true;
    const g = ctx.createGain();
    g.gain.value = amp;
    nSrc.connect(g);
    nSrc.start();
    stops.push(() => { try { nSrc.stop(); } catch {} });
    return g;
  };

  if (mode === 'digicam02') {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 240 + c * 140;
    const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 1850; body.Q.value = 1.4; body.gain.value = 3 + c * 5.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5100 - c * 2100;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18 - c * 18; comp.ratio.value = 4 + c * 10;
    const crush = ctx.createWaveShaper(); crush.curve = makeQuantize(Math.max(5, Math.round(28 - c * 21)), 1.15 + c * 2.1);
    src.connect(hp); hp.connect(body); body.connect(lp); lp.connect(comp); comp.connect(crush); crush.connect(dest);
  } else if (mode === 'handycam') {
    const mix = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2100; pk.Q.value = 1.2; pk.gain.value = 2.5 + c * 3.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6800 - c * 1600;
    const agc = ctx.createDynamicsCompressor(); agc.threshold.value = -24 - c * 22; agc.ratio.value = 6 + c * 14;
    const sat = ctx.createWaveShaper(); sat.curve = makeSat(1.05 + c * 1.9);
    src.connect(mix); makeHiss(0.008 * cScale).connect(mix);
    mix.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(agc); agc.connect(sat); sat.connect(dest);
  } else if (mode === 'hi8tape') {
    const mix = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1400; pk.Q.value = 1.1; pk.gain.value = 3 + c * 4.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5400 - c * 1600;
    const agc = ctx.createDynamicsCompressor(); agc.threshold.value = -26 - c * 22; agc.ratio.value = 8 + c * 12;
    const sat = ctx.createWaveShaper(); sat.curve = makeSat(1.3 + c * 3.1);
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 60;
    const hg = ctx.createGain(); hg.gain.value = 0.006 * cScale; osc.connect(hg); osc.start();
    stops.push(() => { try { osc.stop(); } catch {} });
    src.connect(mix); makeHiss(0.014 * cScale).connect(mix); hg.connect(mix);
    mix.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(agc); agc.connect(sat); sat.connect(dest);
  } else {
    src.connect(dest);
  }

  return {
    stream: dest.stream,
    cleanup: () => {
      stops.forEach((fn) => fn());
      ctx.close().catch(() => {});
    },
  };
}
