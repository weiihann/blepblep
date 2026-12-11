import type { FloorId } from '../../shared/domain.ts';

interface VoiceSpec {
  readonly frequency: number;
  readonly endFrequency?: number;
  readonly type: OscillatorType;
  readonly gain: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly delaySec?: number;
  readonly filterHz?: number;
  readonly filterQ?: number;
  readonly detuneCents?: number;
}

type AudioContextConstructor = new () => AudioContext;

const MAX_VOICES = 12;
const VINYL_LOWPASS_HZ = 3400;
const VINYL_LOWPASS_Q = 0.55;
const COMPRESSOR_THRESHOLD_DB = -18;
const COMPRESSOR_RATIO = 4;
const MASTER_GAIN = 0.68;

const PENTATONIC_HZ: readonly number[] = [
  261.63,
  293.66,
  329.63,
  392.0,
  440.0,
  523.25,
  587.33,
  659.25,
  783.99,
  880.0,
  1046.5,
] as const;

const FLOOR_CHORDS_HZ: Readonly<Record<FloorId, readonly number[]>> = {
  1: [220.0, 261.63, 329.63],
  2: [261.63, 329.63, 392.0],
  3: [293.66, 392.0, 440.0, 587.33],
  4: [329.63, 440.0, 523.25, 659.25],
  5: [261.63, 329.63, 392.0, 493.88, 587.33, 783.99],
} as const;

const RATE_LIMIT_MS: Readonly<Record<string, number>> = {
  hop: 75,
  nod: 80,
  chat: 90,
  elevator: 180,
  floorReveal: 260,
  reed: 65,
};

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function resolveAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const scope: unknown = globalThis;
  if (typeof scope !== 'object' || scope === null) {
    return null;
  }
  if ('AudioContext' in scope) {
    const candidate = (scope as { readonly AudioContext: unknown }).AudioContext;
    if (typeof candidate === 'function') {
      return candidate as AudioContextConstructor;
    }
  }
  if ('webkitAudioContext' in scope) {
    const candidate = (scope as { readonly webkitAudioContext: unknown })
      .webkitAudioContext;
    if (typeof candidate === 'function') {
      return candidate as AudioContextConstructor;
    }
  }
  return null;
}

export class SoundEngine {
  private enabled = false;
  private context: AudioContext | null = null;
  private busInput: AudioNode | null = null;
  private activeVoices = 0;
  private readonly lastPlayedMs = new Map<string, number>();

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.ensureContext();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public unlock(): void {
    if (this.enabled) {
      this.ensureContext();
    }
  }

  public playHop(): void {
    if (!this.enabled || !this.allowRate('hop')) {
      return;
    }
    this.spawnVoice({
      frequency: 220,
      endFrequency: 460,
      type: 'sine',
      gain: 0.11,
      attackSec: 0.004,
      decaySec: 0.085,
      filterHz: 1800,
    });
  }

  public playNod(): void {
    if (!this.enabled || !this.allowRate('nod')) {
      return;
    }
    this.spawnVoice({
      frequency: 440,
      endFrequency: 329.63,
      type: 'triangle',
      gain: 0.095,
      attackSec: 0.004,
      decaySec: 0.08,
      filterHz: 2100,
    });
    this.spawnVoice({
      frequency: 329.63,
      endFrequency: 392.0,
      type: 'sine',
      gain: 0.08,
      attackSec: 0.004,
      decaySec: 0.095,
      delaySec: 0.055,
      filterHz: 2200,
    });
  }

  public playChat(): void {
    if (!this.enabled || !this.allowRate('chat')) {
      return;
    }
    this.spawnVoice({
      frequency: 660,
      endFrequency: 1020,
      type: 'sine',
      gain: 0.1,
      attackSec: 0.005,
      decaySec: 0.085,
    });
    this.spawnVoice({
      frequency: 980,
      endFrequency: 1240,
      type: 'triangle',
      gain: 0.06,
      attackSec: 0.005,
      decaySec: 0.075,
      delaySec: 0.06,
    });
  }

  public playElevator(direction: 'up' | 'down'): void {
    if (!this.enabled || !this.allowRate('elevator')) {
      return;
    }
    const notes: readonly number[] =
      direction === 'up'
        ? [329.63, 392.0, 523.25]
        : [523.25, 392.0, 329.63];
    for (let i = 0; i < notes.length; i += 1) {
      const hz = notes[i] ?? 392.0;
      this.spawnVoice({
        frequency: hz,
        type: i === notes.length - 1 ? 'sine' : 'triangle',
        gain: 0.11 - i * 0.012,
        attackSec: 0.006,
        decaySec: i === notes.length - 1 ? 0.36 : 0.16,
        delaySec: i * 0.065,
        filterHz: 2600,
      });
    }
  }

  public playFloorReveal(floorId: FloorId): void {
    if (!this.enabled || !this.allowRate('floorReveal')) {
      return;
    }
    const chord = FLOOR_CHORDS_HZ[floorId];
    for (let i = 0; i < chord.length; i += 1) {
      const hz = chord[i] ?? 329.63;
      this.spawnVoice({
        frequency: hz,
        type: i % 2 === 0 ? 'triangle' : 'sine',
        gain: Math.max(0.055, 0.115 - i * 0.009),
        attackSec: 0.008,
        decaySec: floorId === 5 ? 0.68 : 0.42,
        delaySec: i * (floorId === 5 ? 0.05 : 0.045),
        detuneCents: (i - (chord.length - 1) * 0.5) * 2.5,
        filterHz: floorId === 1 ? 1800 : 2900,
      });
    }
  }

  public playReedPluck(index: number): void {
    if (!this.enabled || !this.allowRate('reed')) {
      return;
    }
    const safeIdx =
      ((Math.trunc(index) % PENTATONIC_HZ.length) + PENTATONIC_HZ.length) %
      PENTATONIC_HZ.length;
    const hz = PENTATONIC_HZ[safeIdx] ?? 392.0;
    this.playRhodesPluck(hz, 0.095);
  }

  public dispose(): void {
    if (this.context !== null) {
      const ctx = this.context;
      this.context = null;
      this.busInput = null;
      this.activeVoices = 0;
      void ctx.close().catch(() => {});
    }
  }

  private playRhodesPluck(frequency: number, gain: number): void {
    this.spawnVoice({
      frequency,
      type: 'sine',
      gain,
      attackSec: 0.005,
      decaySec: 0.34,
    });
    this.spawnVoice({
      frequency: frequency * 2,
      type: 'triangle',
      gain: gain * 0.34,
      attackSec: 0.003,
      decaySec: 0.16,
      detuneCents: 3,
      filterHz: 2800,
    });
  }

  private allowRate(key: string): boolean {
    const minInterval = RATE_LIMIT_MS[key] ?? 80;
    const now = nowMs();
    const prev = this.lastPlayedMs.get(key);
    if (prev !== undefined && now - prev < minInterval) {
      return false;
    }
    this.lastPlayedMs.set(key, now);
    return true;
  }

  private ensureContext(): AudioContext | null {
    if (this.context !== null) {
      if (this.context.state === 'suspended') {
        void this.context.resume().catch(() => {});
      }
      return this.context;
    }

    const Ctor = resolveAudioContextCtor();
    if (Ctor === null) {
      return null;
    }

    try {
      const ctx = new Ctor();
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = VINYL_LOWPASS_HZ;
      lowpass.Q.value = VINYL_LOWPASS_Q;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = COMPRESSOR_THRESHOLD_DB;
      compressor.ratio.value = COMPRESSOR_RATIO;
      compressor.knee.value = 12;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = MASTER_GAIN;

      lowpass.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.context = ctx;
      this.busInput = lowpass;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }

  private spawnVoice(spec: VoiceSpec): void {
    if (this.activeVoices >= MAX_VOICES) {
      return;
    }
    const ctx = this.ensureContext();
    const bus = this.busInput;
    if (ctx === null || bus === null || ctx.state !== 'running') {
      return;
    }

    const start = ctx.currentTime + (spec.delaySec ?? 0);
    const peakTime = start + Math.max(0.002, spec.attackSec);
    const endTime = peakTime + Math.max(0.02, spec.decaySec);

    const osc = ctx.createOscillator();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.frequency, start);
    if (spec.endFrequency !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, spec.endFrequency),
        endTime,
      );
    }
    if (spec.detuneCents !== undefined) {
      osc.detune.setValueAtTime(spec.detuneCents, start);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, spec.gain), peakTime);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);

    let voiceFilter: BiquadFilterNode | null = null;
    if (spec.filterHz !== undefined) {
      voiceFilter = ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      voiceFilter.frequency.setValueAtTime(spec.filterHz, start);
      if (spec.filterQ !== undefined) {
        voiceFilter.Q.setValueAtTime(spec.filterQ, start);
      }
      osc.connect(voiceFilter);
      voiceFilter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(bus);

    this.activeVoices += 1;
    let released = false;
    const release = (): void => {
      if (released) {
        return;
      }
      released = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      osc.disconnect();
      if (voiceFilter !== null) {
        voiceFilter.disconnect();
      }
      env.disconnect();
    };

    osc.onended = release;
    osc.start(start);
    osc.stop(endTime + 0.02);
  }
}
