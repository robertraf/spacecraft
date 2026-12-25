/**
 * @fileoverview Plays the recorded world audio: crossfaded ambience and music
 * beds, loops whose level follows the game, and one-shot effects.
 *
 * @module AudioEngine
 */

const BASE = `${import.meta.env.BASE_URL}assets/audio/`;
const MUTE_KEY = 'spacecraft.muted';

/** Loop files carry this much wrapped audio on each end, to hide encoder padding. */
const LOOP_LEAD_S = 0.5;

const BED_FADE_S = 2.5;

interface Manifest {
  loops: Record<string, { file: string; length: number }>;
  shots: Record<string, { file: string }>;
}

interface Voice {
  name: string;
  gain: GainNode;
  source: AudioBufferSourceNode;
}

export type Bed = 'ambience' | 'music';

export class AudioEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private manifest: Promise<Manifest | null> | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly beds = new Map<Bed, Voice>();
  private readonly wantedBeds = new Map<Bed, string>();
  private readonly loops = new Map<string, Voice | 'loading'>();
  private isMuted = localStorage.getItem(MUTE_KEY) === '1';
  private disposed = false;

  get muted(): boolean {
    return this.isMuted;
  }

  /** Must run inside a user gesture, or the browser keeps audio silent. */
  start(): void {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = this.isMuted ? 0 : 1;
      this.master.connect(this.context.destination);
      void this.loadManifest().then(manifest => {
        for (const name of Object.keys(manifest?.shots ?? {})) void this.buffer(name);
      });
      for (const [bed, name] of this.wantedBeds) void this.playBed(bed, name);
    }
    void this.context.resume().catch(() => undefined);
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    if (this.context) this.master!.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, 0.05);
  }

  setSuspended(suspended: boolean): void {
    if (!this.context) return;
    void (suspended ? this.context.suspend() : this.context.resume()).catch(() => undefined);
  }

  /** Crossfades a background layer to another loop. */
  setBed(bed: Bed, name: string): void {
    if (this.wantedBeds.get(bed) === name) return;
    this.wantedBeds.set(bed, name);
    if (this.context) void this.playBed(bed, name);
  }

  /** Keeps a loop running at a level. Level 0 leaves it silent. */
  setLoop(name: string, level: number, rate = 1): void {
    if (!this.context) return;
    const voice = this.loops.get(name);
    if (!voice) {
      if (level <= 0.001) return;
      this.loops.set(name, 'loading');
      void this.startLoop(name, 0).then(started => {
        if (started) this.loops.set(name, started);
      });
      return;
    }
    if (voice === 'loading') return;
    const now = this.context.currentTime;
    voice.gain.gain.setTargetAtTime(level, now, 0.08);
    voice.source.playbackRate.setTargetAtTime(rate, now, 0.12);
  }

  play(name: string, options: { volume?: number; rate?: number } = {}): void {
    if (!this.context) return;
    void this.buffer(name).then(buffer => {
      if (!buffer || !this.context || this.disposed) return;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = options.rate ?? 1;
      const gain = this.context.createGain();
      gain.gain.value = options.volume ?? 1;
      source.connect(gain).connect(this.master!);
      source.start();
    });
  }

  /** Resolves once every sound asked for so far has loaded or failed. */
  async settled(): Promise<void> {
    await this.loadManifest();
    await Promise.all(this.buffers.values());
  }

  dispose(): void {
    this.disposed = true;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }

  private async playBed(bed: Bed, name: string): Promise<void> {
    const next = await this.startLoop(name, 0);
    if (!next || !this.context) return;
    if (this.wantedBeds.get(bed) !== name) {
      next.source.stop();
      return;
    }
    const now = this.context.currentTime;
    const previous = this.beds.get(bed);
    if (previous) {
      previous.gain.gain.setTargetAtTime(0, now, BED_FADE_S / 3);
      previous.source.stop(now + BED_FADE_S * 2);
    }
    next.gain.gain.setTargetAtTime(bed === 'music' ? 0.55 : 0.9, now, BED_FADE_S / 3);
    this.beds.set(bed, next);
  }

  private async startLoop(name: string, level: number): Promise<Voice | null> {
    const manifest = await this.loadManifest();
    const buffer = await this.buffer(name);
    const entry = manifest?.loops[name];
    if (!entry || !buffer || !this.context || this.disposed) return null;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = LOOP_LEAD_S;
    source.loopEnd = LOOP_LEAD_S + entry.length;
    const gain = this.context.createGain();
    gain.gain.value = level;
    source.connect(gain).connect(this.master!);
    source.start(0, LOOP_LEAD_S);
    return { name, gain, source };
  }

  private loadManifest(): Promise<Manifest | null> {
    this.manifest ??= fetch(`${BASE}manifest.json`)
      .then(response => response.json() as Promise<Manifest>)
      .catch(error => {
        console.warn('World audio is unavailable', error);
        this.manifest = null;
        return null;
      });
    return this.manifest;
  }

  private buffer(name: string): Promise<AudioBuffer | null> {
    let pending = this.buffers.get(name);
    if (!pending) {
      pending = this.loadBuffer(name).catch(error => {
        console.warn(`Sound ${name} is unavailable`, error);
        this.buffers.delete(name);
        return null;
      });
      this.buffers.set(name, pending);
    }
    return pending;
  }

  private async loadBuffer(name: string): Promise<AudioBuffer | null> {
    const manifest = await this.loadManifest();
    const entry = manifest?.loops[name] ?? manifest?.shots[name];
    if (!entry || !this.context) return null;
    const response = await fetch(BASE + entry.file);
    return this.context.decodeAudioData(await response.arrayBuffer());
  }
}
