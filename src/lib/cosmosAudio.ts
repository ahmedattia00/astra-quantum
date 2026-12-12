// Generative Cinematic Space Music & Live Motion-Reactive Synthesizer (Pure Web Audio API)
// Features: Algorithmic Stereo Hall Reverb, Ping-Pong Space Delay, 4-Chord Evolving Sci-Fi Soundtrack,
// Generative Glass-Harp Arpeggiator, and Distinct In-Key Motion-Reactive Musical FX!

interface ChordDef {
  name: string;
  bass: number;
  pad: number[]; // Warm 4-voice chord voicing
  scale: number[]; // In-key melodic notes (D Dorian / D minor9 cosmic palette)
}

// Lush cinematic Interstellar-inspired 4-chord progression (Dm9 -> Bbmaj7 -> Fmaj9 -> C6/9)
const COSMIC_CHORDS: ChordDef[] = [
  {
    name: 'Dm9',
    bass: 73.42, // D2
    pad: [146.83, 220.0, 261.63, 329.63], // D3, A3, C4, E4
    scale: [293.66, 329.63, 349.23, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5],
  },
  {
    name: 'Bbmaj7',
    bass: 58.27, // Bb1
    pad: [116.54, 174.61, 220.0, 293.66], // Bb2, F3, A3, D4
    scale: [233.08, 293.66, 349.23, 440.0, 466.16, 587.33, 698.46, 880.0, 932.33, 1174.66],
  },
  {
    name: 'Fmaj9',
    bass: 87.31, // F2
    pad: [174.61, 220.0, 261.63, 329.63], // F3, A3, C4, E4
    scale: [261.63, 329.63, 349.23, 392.0, 440.0, 523.25, 659.25, 698.46, 783.99, 1046.5],
  },
  {
    name: 'C6/9',
    bass: 65.41, // C2
    pad: [130.81, 196.0, 220.0, 293.66], // C3, G3, A3, D4
    scale: [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0],
  },
];

class CosmosAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private padBus: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;

  private enabled = false;
  private chordIndex = 0;
  private chordTimer: number | null = null;
  private arpTimer: number | null = null;
  private arpStep = 0;
  private activePadOscs: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

  // Smooth motion-FX rate limiters so rapid mouse/wheel movements become fluid music instead of noise
  private lastHoverAt = 0;
  private lastZoomAt = 0;
  private lastPanAt = 0;
  private lastOrbitAt = 0;

  private ensureAudioGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Soft studio limiter/compressor for velvety balanced cinematic mix
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.015;
      comp.release.value = 0.25;
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(comp);
      this.masterGain = master;

      const dry = ctx.createGain();
      dry.gain.value = 0.78;
      dry.connect(master);
      this.dryBus = dry;

      // Lush 2.6-second Algorithmic Stereo Cosmic Hall Reverb
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createSpaceImpulseResponse(ctx, 2.6, 2.8);
      const reverbFilter = ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.value = 3400;
      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.46;
      reverbSend.connect(convolver);
      convolver.connect(reverbFilter);
      reverbFilter.connect(master);
      this.reverbSend = reverbSend;

      // Warm Stereo Ping-Pong Echo Delay
      const delayL = ctx.createDelay(1.2);
      const delayR = ctx.createDelay(1.2);
      delayL.delayTime.value = 0.36;
      delayR.delayTime.value = 0.52;

      const fbL = ctx.createGain();
      const fbR = ctx.createGain();
      fbL.gain.value = 0.34;
      fbR.gain.value = 0.32;

      const delayTone = ctx.createBiquadFilter();
      delayTone.type = 'lowpass';
      delayTone.frequency.value = 2100;

      const panL = ctx.createStereoPanner();
      const panR = ctx.createStereoPanner();
      panL.pan.value = -0.62;
      panR.pan.value = 0.62;

      const delaySend = ctx.createGain();
      delaySend.gain.value = 0.28;

      delaySend.connect(delayTone);
      delayTone.connect(delayL);
      delayL.connect(panL);
      panL.connect(master);
      delayL.connect(fbL);
      fbL.connect(delayR);
      delayR.connect(panR);
      panR.connect(master);
      delayR.connect(fbR);
      fbR.connect(delayL);
      this.delaySend = delaySend;

      // Dedicated Warm Pad Filter Bus for the Evolving Background Soundtrack
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.value = 540;
      padFilter.Q.value = 0.9;

      const padBus = ctx.createGain();
      padBus.gain.value = 0.9;
      padBus.connect(padFilter);
      padFilter.connect(dry);
      padFilter.connect(reverbSend);
      this.padFilter = padFilter;
      this.padBus = padBus;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  // Generate a smooth stereo velvet hall impulse response procedurally
  private createSpaceImpulseResponse(
    ctx: AudioContext,
    durationSec: number,
    decay: number
  ): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const buffer = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Soft fade-in + exponential velvet tail
        const env = Math.min(1, i / (rate * 0.04)) * Math.pow(1 - t, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.48;
      }
    }
    return buffer;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(on: boolean): boolean {
    if (on === this.enabled) return this.enabled;
    this.enabled = on;

    if (on) {
      const ctx = this.ensureAudioGraph();
      if (!ctx || !this.masterGain) {
        this.enabled = false;
        return false;
      }
      this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(0.88, ctx.currentTime, 0.45);
      this.startSoundtrack();
      this.playWarmChordAccent();
    } else {
      this.stopSoundtrack();
      if (this.ctx && this.masterGain) {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.22);
      }
    }
    return this.enabled;
  }

  private get currentChord(): ChordDef {
    return COSMIC_CHORDS[this.chordIndex % COSMIC_CHORDS.length];
  }

  // Start the evolving 4-chord cinematic background soundtrack + generative glass-harp pulse
  private startSoundtrack(): void {
    this.stopSoundtrack();
    this.chordIndex = 0;
    this.arpStep = 0;

    this.triggerPadChord(this.currentChord);

    // Smoothly transition to the next lush cinematic chord every 6.8 seconds
    this.chordTimer = window.setInterval(() => {
      if (!this.enabled) return;
      this.chordIndex = (this.chordIndex + 1) % COSMIC_CHORDS.length;
      this.triggerPadChord(this.currentChord);
    }, 6800);

    // Delicate generative glass-harp arpeggio woven into the background score
    const arpPattern = [0, 3, 5, 4, 7, 5, 2, 6];
    this.arpTimer = window.setInterval(() => {
      if (!this.enabled || !this.ctx) return;
      const chord = this.currentChord;
      // Leave gentle musical breathing rests occasionally
      if (this.arpStep % 7 === 6) {
        this.arpStep += 1;
        return;
      }
      const noteIdx = arpPattern[this.arpStep % arpPattern.length] % chord.scale.length;
      const freq = chord.scale[noteIdx];
      const pan = Math.sin(this.arpStep * 0.9) * 0.48;
      this.playMusicalVoice({
        freq,
        type: 'triangle',
        peak: 0.032,
        attack: 0.025,
        duration: 1.55,
        pan,
        sendDelay: true,
        filterHz: 1850,
      });
      this.arpStep += 1;
    }, 850);
  }

  private stopSoundtrack(): void {
    if (this.chordTimer !== null) {
      window.clearInterval(this.chordTimer);
      this.chordTimer = null;
    }
    if (this.arpTimer !== null) {
      window.clearInterval(this.arpTimer);
      this.arpTimer = null;
    }
    this.fadeOutActivePads();
  }

  private fadeOutActivePads(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const toStop = this.activePadOscs;
    this.activePadOscs = [];
    for (const item of toStop) {
      try {
        item.gain.gain.cancelScheduledValues(now);
        item.gain.gain.setTargetAtTime(0.0001, now, 0.55);
        item.osc.stop(now + 2.2);
      } catch {
        // Already stopped
      }
    }
  }

  private triggerPadChord(chord: ChordDef): void {
    if (!this.ctx || !this.padBus || !this.padFilter) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Cross-fade previous chord voices smoothly
    this.fadeOutActivePads();

    // Gently swell the pad filter on each chord change for cinematic warmth
    this.padFilter.frequency.cancelScheduledValues(now);
    this.padFilter.frequency.setValueAtTime(340, now);
    this.padFilter.frequency.linearRampToValueAtTime(760, now + 3.2);
    this.padFilter.frequency.linearRampToValueAtTime(420, now + 6.6);

    // 1. Deep Warm Sub-Bass Root
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(chord.bass, now);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.068, now + 1.4);
    subOsc.connect(subGain);
    subGain.connect(this.padBus);
    subOsc.start(now);
    this.activePadOscs.push({ osc: subOsc, gain: subGain });

    // 2. Lush Stereo-Detuned Velvet String Pad Voices
    chord.pad.forEach((freq, idx) => {
      const detunes = [-5, 5];
      detunes.forEach((cents, dIdx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const panner = ctx.createStereoPanner();
        osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime(cents, now);
        panner.pan.value = dIdx === 0 ? -0.45 : 0.45;

        const targetAmp = idx % 2 === 0 ? 0.014 : 0.022;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(targetAmp, now + 1.9);

        osc.connect(g);
        g.connect(panner);
        panner.connect(this.padBus!);
        osc.start(now);
        this.activePadOscs.push({ osc, gain: g });
      });
    });
  }

  private playWarmChordAccent(): void {
    const sc = this.currentChord.scale;
    this.playMusicalVoice({ freq: sc[0], type: 'sine', peak: 0.06, duration: 1.2, pan: -0.3, sendDelay: true });
    this.playMusicalVoice({ freq: sc[3], type: 'triangle', peak: 0.05, duration: 1.4, delay: 0.09, pan: 0.3, sendDelay: true });
    this.playMusicalVoice({ freq: sc[5], type: 'sine', peak: 0.045, duration: 1.6, delay: 0.18, pan: 0, sendDelay: true });
  }

  private playMusicalVoice(opts: {
    freq: number;
    endFreq?: number;
    type?: OscillatorType;
    peak: number;
    attack?: number;
    duration: number;
    delay?: number;
    pan?: number;
    filterHz?: number;
    sendDelay?: boolean;
  }): void {
    if (!this.enabled || !this.ctx || !this.dryBus || !this.reverbSend) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const attack = opts.attack ?? 0.015;

    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, start);
    if (opts.endFreq && opts.endFreq !== opts.freq) {
      osc.frequency.exponentialRampToValueAtTime(opts.endFreq, start + opts.duration * 0.85);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, opts.peak), start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);

    let tail: AudioNode = env;
    if (opts.filterHz) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(opts.filterHz, start);
      osc.connect(flt);
      flt.connect(env);
    } else {
      osc.connect(env);
    }

    if (typeof opts.pan === 'number') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, opts.pan)), start);
      tail.connect(panner);
      tail = panner;
    }

    tail.connect(this.dryBus);
    tail.connect(this.reverbSend);
    if (opts.sendDelay && this.delaySend) {
      tail.connect(this.delaySend);
    }

    osc.start(start);
    osc.stop(start + opts.duration + 0.08);
  }

  // =========================================================================
  // LIVE MOTION-REACTIVE MUSICAL FX (Unique In-Key Voice for EVERY Gesture!)
  // =========================================================================

  // 1. Hovering across Coin Planets -> In-Key Harp/Celesta Glissando scaled by Rank, Momentum & Screen X Pan!
  public playPlanetHover(params: {
    rank: number;
    change24h: number;
    isSurging: boolean;
    screenXRatio: number; // 0 (left) .. 1 (right)
  }): void {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastHoverAt < 75) return;
    this.lastHoverAt = now;

    const scale = this.currentChord.scale;
    // Giant mega-caps (rank 1..10) resonate lower/warmer; outer moons chime higher & crystalline!
    const rankFrac = Math.min(1, Math.log10(Math.max(1, params.rank)) / 2);
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor(rankFrac * scale.length)));
    const baseFreq = scale[idx];
    const pan = (params.screenXRatio - 0.5) * 1.4;

    if (params.change24h >= 0) {
      // Bright luminous celesta pluck
      this.playMusicalVoice({
        freq: baseFreq,
        type: 'triangle',
        peak: 0.055,
        attack: 0.008,
        duration: 0.55,
        pan,
        filterHz: 3200,
        sendDelay: true,
      });
      if (params.isSurging) {
        // Harmonic fifth shimmer for surging breakout coins!
        this.playMusicalVoice({
          freq: baseFreq * 1.5,
          type: 'sine',
          peak: 0.032,
          attack: 0.012,
          duration: 0.72,
          delay: 0.04,
          pan,
          sendDelay: true,
        });
      }
    } else {
      // Soft velvety mellow Rhodes-like minor glass tone
      this.playMusicalVoice({
        freq: baseFreq * 0.5,
        type: 'sine',
        peak: 0.055,
        attack: 0.015,
        duration: 0.62,
        pan,
        filterHz: 1400,
        sendDelay: true,
      });
    }
  }

  // 2. Deep-Space Zoom In / Out -> Distinct Pitch-Tracked Rising Crystal vs. Falling Space Whoosh!
  public playZoomMotion(zoom: number, zoomingIn: boolean): void {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastZoomAt < 90) return;
    this.lastZoomAt = now;

    const scale = this.currentChord.scale;
    // Map zoom (0.12 .. 6.0) musically across our scale octaves
    const zNorm = Math.min(1, Math.max(0, (Math.log(zoom) - Math.log(0.12)) / (Math.log(6.0) - Math.log(0.12))));
    const idx = Math.min(scale.length - 1, Math.floor(zNorm * (scale.length - 1)));
    const note = scale[idx];

    if (zoomingIn) {
      // Diving closer: crisp ascending crystalline harmonic bend
      this.playMusicalVoice({
        freq: note * 0.92,
        endFreq: note * 1.06,
        type: 'sine',
        peak: 0.042,
        attack: 0.015,
        duration: 0.28,
        filterHz: 2600 + zNorm * 2200,
        sendDelay: true,
      });
    } else {
      // Pulling far back into deep space: warm expansive descending fifth resonance
      this.playMusicalVoice({
        freq: note * 0.65,
        endFreq: note * 0.48,
        type: 'triangle',
        peak: 0.044,
        attack: 0.02,
        duration: 0.34,
        filterHz: 1200 + zNorm * 900,
      });
    }
  }

  // 3. 360° 3D Galaxy Orbit Spin -> Silky Spatial Bowed-Glass Shimmer reacting to Spin Speed & Tilt Pitch!
  public playOrbitSpin(speed: number, pitchRad: number, dirX: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastOrbitAt < 105) return;
    this.lastOrbitAt = now;

    const scale = this.currentChord.scale;
    const pitchNorm = (pitchRad + 1.25) / 2.5;
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor(pitchNorm * scale.length)));
    const freq = scale[idx];
    const energy = Math.min(1, speed / 26);

    this.playMusicalVoice({
      freq,
      endFreq: freq * (dirX >= 0 ? 1.04 : 0.96),
      type: 'sine',
      peak: 0.018 + energy * 0.032,
      attack: 0.04,
      duration: 0.42,
      pan: Math.max(-0.85, Math.min(0.85, dirX * 0.08)),
      filterHz: 1500 + energy * 2400,
      sendDelay: true,
    });
  }

  // 4. Unrestricted Free Pan Glide -> Subtle Stereo-Panned Cosmic Air Breeze matching drag direction!
  public playPanGlide(speed: number, dx: number): void {
    if (!this.enabled || speed < 5) return;
    const now = performance.now();
    if (now - this.lastPanAt < 130) return;
    this.lastPanAt = now;

    const scale = this.currentChord.scale;
    const energy = Math.min(1, speed / 35);
    const freq = scale[Math.floor(energy * 4) % scale.length] * 0.5;
    const pan = Math.max(-0.85, Math.min(0.85, dx / 22));

    this.playMusicalVoice({
      freq,
      endFreq: freq * (dx >= 0 ? 1.05 : 0.95),
      type: 'triangle',
      peak: 0.016 + energy * 0.024,
      attack: 0.035,
      duration: 0.36,
      pan,
      filterHz: 680 + energy * 850,
    });
  }

  // 5. Sector Constellation Switch -> Unique Musical Signature Interval per Sector!
  public playSectorShift(sectorIndex: number): void {
    if (!this.enabled) return;
    const scale = this.currentChord.scale;
    const i1 = Math.abs(sectorIndex) % (scale.length - 2);
    const i2 = (i1 + 2) % scale.length;
    this.playMusicalVoice({
      freq: scale[i1],
      type: 'triangle',
      peak: 0.055,
      duration: 0.55,
      pan: -0.25,
      sendDelay: true,
    });
    this.playMusicalVoice({
      freq: scale[i2],
      type: 'sine',
      peak: 0.048,
      duration: 0.72,
      delay: 0.065,
      pan: 0.25,
      sendDelay: true,
    });
  }

  // 6. Liquidity Pulse Radar Toggle -> Sleek Futuristic Sonar-Synth Ping with Echo
  public playRadarSweep(active: boolean): void {
    if (!this.enabled) return;
    const scale = this.currentChord.scale;
    if (active) {
      this.playMusicalVoice({
        freq: scale[5],
        endFreq: scale[7],
        type: 'sine',
        peak: 0.07,
        attack: 0.01,
        duration: 0.75,
        sendDelay: true,
      });
      this.playMusicalVoice({
        freq: scale[8],
        type: 'triangle',
        peak: 0.045,
        delay: 0.11,
        duration: 0.9,
        sendDelay: true,
      });
    } else {
      this.playMusicalVoice({
        freq: scale[4],
        endFreq: scale[2],
        type: 'sine',
        peak: 0.045,
        duration: 0.4,
      });
    }
  }

  // 7. Chart Card Open / Expand / Close -> Distinct Glass UI Musical Feedback
  public playChartAction(action: 'open' | 'expand' | 'close'): void {
    if (!this.enabled) return;
    const scale = this.currentChord.scale;
    if (action === 'open') {
      this.playMusicalVoice({ freq: scale[3], type: 'triangle', peak: 0.055, duration: 0.45, sendDelay: true });
      this.playMusicalVoice({ freq: scale[6], type: 'sine', peak: 0.048, delay: 0.055, duration: 0.65, sendDelay: true });
    } else if (action === 'expand') {
      this.playMusicalVoice({ freq: scale[1], type: 'triangle', peak: 0.055, duration: 0.7, pan: -0.3, sendDelay: true });
      this.playMusicalVoice({ freq: scale[4], type: 'sine', peak: 0.055, delay: 0.05, duration: 0.85, pan: 0.3, sendDelay: true });
      this.playMusicalVoice({ freq: scale[7], type: 'sine', peak: 0.05, delay: 0.11, duration: 1.0, sendDelay: true });
    } else {
      this.playMusicalVoice({ freq: scale[5], endFreq: scale[2], type: 'sine', peak: 0.042, duration: 0.38 });
    }
  }

  // 8. Hyper-Jump Warp Fly-To -> Cinematic Sub-Pulse + Harmonic Riser + Arrival Shimmer
  public playHyperJump(): void {
    if (!this.enabled) return;
    const chord = this.currentChord;
    this.playMusicalVoice({
      freq: chord.bass * 2,
      endFreq: chord.bass,
      type: 'sine',
      peak: 0.085,
      attack: 0.03,
      duration: 0.75,
    });
    this.playMusicalVoice({
      freq: chord.scale[2],
      endFreq: chord.scale[7],
      type: 'triangle',
      peak: 0.06,
      attack: 0.05,
      duration: 0.55,
      filterHz: 3200,
      sendDelay: true,
    });
    this.playMusicalVoice({
      freq: chord.scale[8],
      type: 'sine',
      peak: 0.055,
      delay: 0.22,
      duration: 1.1,
      pan: 0.25,
      sendDelay: true,
    });
    this.playMusicalVoice({
      freq: chord.scale[5],
      type: 'sine',
      peak: 0.045,
      delay: 0.28,
      duration: 1.15,
      pan: -0.25,
      sendDelay: true,
    });
  }

  // 9. New Live Automated Trade Executed -> Inspiring Ascending Harmonic Triad
  public playTradeOpen(): void {
    if (!this.enabled) return;
    const sc = this.currentChord.scale;
    this.playMusicalVoice({ freq: sc[2], type: 'triangle', peak: 0.075, duration: 0.7, pan: -0.35, sendDelay: true });
    this.playMusicalVoice({ freq: sc[4], type: 'triangle', peak: 0.07, delay: 0.08, duration: 0.85, pan: 0, sendDelay: true });
    this.playMusicalVoice({ freq: sc[7], type: 'sine', peak: 0.068, delay: 0.16, duration: 1.15, pan: 0.35, sendDelay: true });
  }

  // 10. Profit Target Hit / Winning Close -> Joyful Radiant Harp Cascade
  public playProfitChime(): void {
    if (!this.enabled) return;
    const sc = this.currentChord.scale;
    [2, 4, 6, 8, 9].forEach((idx, i) => {
      this.playMusicalVoice({
        freq: sc[Math.min(sc.length - 1, idx)],
        type: i % 2 === 0 ? 'triangle' : 'sine',
        peak: 0.072,
        delay: i * 0.075,
        duration: 1.25,
        pan: (i - 2) * 0.28,
        sendDelay: true,
      });
    });
  }

  public playSelectPing(): void {
    this.playChartAction('open');
  }

  public dispose(): void {
    this.enabled = false;
    this.stopSoundtrack();
  }
}

export const cosmosAudio = new CosmosAudioEngine();
