import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from './AudioEngine';

const MANIFEST = {
  loops: Object.fromEntries(['forest', 'space', 'song', 'engine'].map(name => [name, { file: `${name}.mp3`, length: 4 }])),
  shots: { jump: { file: 'jump.mp3' } },
};

const param = () => ({ value: 0, setTargetAtTime: vi.fn() });

class FakeContext {
  static all: FakeContext[] = [];
  state = 'running';
  currentTime = 0;
  destination = {};
  playing = new Set<string>();

  constructor() {
    FakeContext.all.push(this);
  }
  createGain() {
    return { gain: param(), connect: (node: unknown) => node };
  }
  createBufferSource() {
    const { playing } = this;
    return {
      buffer: null as string | null,
      playbackRate: param(),
      connect: (node: unknown) => node,
      start() { playing.add(this.buffer!); },
      stop() { playing.delete(this.buffer!); },
    };
  }
  /** Stands in for a decoded sound: the name of its file. */
  decodeAudioData = async (data: string) => data;
  suspend = async () => { this.state = 'suspended'; };
  resume = async () => { this.state = 'running'; };
  close = async () => { this.state = 'closed'; };
}

describe('muted audio', () => {
  const requests: string[] = [];
  let store: Record<string, string>;
  /** While set, sound files keep downloading. */
  let hold: boolean;
  let engine: AudioEngine;
  const running = () => FakeContext.all.filter(context => context.state !== 'closed');
  const settle = () => vi.advanceTimersByTimeAsync(1);
  const fade = () => vi.advanceTimersByTimeAsync(1000);

  async function create(muted: boolean) {
    store = muted ? { 'spacecraft.muted': '1' } : {};
    vi.resetModules();
    engine = new (await import('./AudioEngine')).AudioEngine();
    engine.setBed('ambience', 'forest');
    engine.setBed('music', 'song');
    engine.start();
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    requests.length = 0;
    FakeContext.all = [];
    hold = false;
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value; },
    });
    vi.stubGlobal('AudioContext', FakeContext);
    vi.stubGlobal('fetch', (url: string, init?: { signal: AbortSignal }) => {
      const file = url.split('/').pop()!;
      requests.push(file);
      if (!init) return Promise.resolve({ json: async () => MANIFEST });
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        if (!hold) resolve({ arrayBuffer: async () => file });
      });
    });
  });
  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('downloads and plays nothing until it is turned on', async () => {
    await create(true);
    engine.setLoop('engine', 0.5);
    engine.play('jump');
    engine.setBed('ambience', 'space');
    engine.setSuspended(false);
    await fade();
    expect(requests).toEqual([]);
    expect(FakeContext.all).toEqual([]);

    engine.setMuted(false);
    await settle();
    expect([...running()[0].playing].sort()).toEqual(['song.mp3', 'space.mp3']);
  });

  it('stays silent when turned on before the game starts', async () => {
    store = { 'spacecraft.muted': '1' };
    vi.resetModules();
    engine = new (await import('./AudioEngine')).AudioEngine();
    engine.setMuted(false);
    expect(FakeContext.all).toEqual([]);
    engine.start();
    expect(running()).toHaveLength(1);
  });

  it('stops all audio after the fade and does not wake with the tab', async () => {
    await create(false);
    engine.setMuted(true);
    expect(running()).toHaveLength(1);
    await fade();
    engine.setSuspended(true);
    engine.setSuspended(false);
    expect(running()).toEqual([]);
  });

  it('comes back with the wanted beds, without downloading them again', async () => {
    await create(false);
    engine.setMuted(true);
    await fade();
    engine.setBed('ambience', 'space');
    engine.setMuted(false);
    await settle();
    expect([...running()[0].playing].sort()).toEqual(['song.mp3', 'space.mp3']);
    expect(requests.filter(file => file === 'song.mp3')).toHaveLength(1);
  });

  it('starts over the downloads that muting cut short', async () => {
    hold = true;
    await create(false);
    engine.setMuted(true);
    await fade();
    hold = false;
    engine.setMuted(false);
    await settle();
    expect([...running()[0].playing].sort()).toEqual(['forest.mp3', 'song.mp3']);
  });

  it('keeps one context through rapid toggling', async () => {
    await create(false);
    for (let i = 0; i < 41; i++) {
      engine.setMuted(i % 2 === 0);
      await vi.advanceTimersByTimeAsync(20);
    }
    engine.setMuted(false);
    await fade();
    expect(FakeContext.all).toHaveLength(1);
    expect([...running()[0].playing].sort()).toEqual(['forest.mp3', 'song.mp3']);
  });
});
