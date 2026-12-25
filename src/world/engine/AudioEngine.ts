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

/** Time constant of the fade when sound is turned on or off. */
const MUTE_FADE_S = 0.05;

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
  /** Sounds in `buffers` that are not ready yet. */
  private readonly loading = new Set<string>();
  private downloads = new AbortController();
  private readonly beds = new Map<Bed, Voice>();
  private readonly wantedBeds = new Map<Bed, string>();
  private readonly loops = new Map<string, Voice | 'loading'>();
  private isMuted = localStorage.getItem(MUTE_KEY) === '1';
  private started = false;
  private closing: ReturnType<typeof setTimeout> | undefined;

  get muted(): boolean {
    return this.isMuted;
  }

  /** Must run inside a user gesture, or the browser keeps audio silent. */
  start(): void {
    this.started = true;
    if (!this.isMuted) this.open();
  }

  /** Muting lets go of all audio work. Unmuting must run inside a user gesture. */
  setMuted(muted: boolean): void {
    this.isMuted = muted;
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    clearTimeout(this.closing);
    if (this.context) this.master!.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, MUTE_FADE_S);
    if (muted) this.closing = setTimeout(() => this.close(), MUTE_FADE_S * 6000);
    else if (this.started) this.open();
  }

  setSuspended(suspended: boolean): void {
    if (!this.context) return;
    void (suspended ? this.context.suspend() : this.context.resume()).catch(() => undefined);
  }

  /** Crossfades a background layer to another loop. */
  setBed(bed: Bed, name: string): void {
    if (this.wantedBeds.get(bed) === name) return;
    this.wantedBeds.set(bed, name);
    if (this.context && !this.isMuted) void this.playBed(bed, name);
  }

  /** Keeps a loop running at a level. Level 0 leaves it silent. */
  setLoop(name: string, level: number, rate = 1): void {
    if (!this.context || this.isMuted) return;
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
    const { context } = this;
    if (!context || this.isMuted) return;
    void this.buffer(name).then(buffer => {
      if (!buffer || context !== this.context) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = options.rate ?? 1;
      const gain = context.createGain();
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
    clearTimeout(this.closing);
    this.started = false;
    this.close();
  }

  /** Starts, or picks up again, what should be heard now. */
  private open(): void {
    if (!this.context) {
      const context = new AudioContext();
      this.context = context;
      this.master = context.createGain();
      this.master.connect(context.destination);
      void this.loadManifest().then(manifest => {
        if (context !== this.context) return;
        for (const name of Object.keys(manifest?.shots ?? {})) void this.buffer(name);
      });
    }
    for (const [bed, name] of this.wantedBeds) {
      if (this.beds.get(bed)?.name !== name) void this.playBed(bed, name);
    }
    void this.context.resume().catch(() => undefined);
  }

  /** Stops all sounds and downloads. Sounds that are ready stay in memory. */
  private close(): void {
    void this.context?.close().catch(() => undefined);
    this.context = null;
    this.beds.clear();
    this.loops.clear();
    this.downloads.abort();
    this.downloads = new AbortController();
    for (const name of this.loading) this.buffers.delete(name);
    this.loading.clear();
  }

  private async playBed(bed: Bed, name: string): Promise<void> {
    const next = await this.startLoop(name, 0);
    if (!next || !this.context) return;
    if (this.wantedBeds.get(bed) !== name || this.beds.get(bed)?.name === name) {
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
    const { context } = this;
    const manifest = await this.loadManifest();
    const buffer = await this.buffer(name);
    const entry = manifest?.loops[name];
    // Muting may have closed the context, and unmuting opened another one.
    if (!entry || !buffer || !context || context !== this.context) return null;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = LOOP_LEAD_S;
    source.loopEnd = LOOP_LEAD_S + entry.length;
    const gain = context.createGain();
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
      const { signal } = this.downloads;
      this.loading.add(name);
      pending = this.loadBuffer(name, signal).catch(error => {
        if (!signal.aborted) {
          console.warn(`Sound ${name} is unavailable`, error);
          this.buffers.delete(name);
        }
        return null;
      }).finally(() => {
        if (!signal.aborted) this.loading.delete(name);
      });
      this.buffers.set(name, pending);
    }
    return pending;
  }

  private async loadBuffer(name: string, signal: AbortSignal): Promise<AudioBuffer | null> {
    const manifest = await this.loadManifest();
    const entry = manifest?.loops[name] ?? manifest?.shots[name];
    if (!entry || !this.context) return null;
    const response = await fetch(BASE + entry.file, { signal });
    const data = await response.arrayBuffer();
    return this.context?.decodeAudioData(data) ?? null;
  }
}
