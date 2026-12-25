import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STALE_AFTER_MS, createSaveQueue } from './saveQueue';

/** Lets the promise callbacks of a settled save run. */
const settle = () => new Promise(resolve => setTimeout(resolve));

describe('save queue', () => {
  let online: boolean;
  let sent: { state: number; ok: () => void; fail: () => void }[];
  let queue: ReturnType<typeof createSaveQueue<number>>;
  let held: number | null;
  let checks: number;
  let saved: number[];
  let overtakenBy: number[];
  let now: number;
  const states = () => sent.map(save => save.state);

  beforeEach(() => {
    online = true;
    sent = [];
    held = null;
    checks = 0;
    saved = [];
    overtakenBy = [];
    now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    queue = createSaveQueue<number>({
      send: state => new Promise<void>((ok, no) => sent.push({ state, ok, fail: () => no(new Error('rejected')) })),
      isConnected: () => online,
      fetchSaved: async () => { checks++; return held; },
      rank: state => state,
      onSaved: state => saved.push(state),
      onOvertaken: state => overtakenBy.push(state),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('sends every new state at once while connected', () => {
    queue.save(1);
    queue.save(2);
    expect(states()).toEqual([1, 2]);
  });

  it('sends only the newest state after an offline spell', () => {
    online = false;
    for (let i = 1; i <= 400; i++) queue.save(i);
    queue.flush();
    expect(states()).toEqual([]);

    online = true;
    queue.flush();
    queue.flush();
    expect(states()).toEqual([400]);
  });

  it('skips a state the server already confirmed', async () => {
    queue.save(1);
    sent[0].ok();
    await settle();
    queue.save(1);
    expect(states()).toEqual([1]);
  });

  it('sends a state again when a newer one may have replaced it', async () => {
    queue.save(1);
    queue.save(2);
    sent[0].ok();
    await settle();
    queue.save(1);
    expect(states()).toEqual([1, 2, 1]);
  });

  it('retries a rejected save once, and still saves later states', async () => {
    queue.save(1);
    sent[0].fail();
    await settle();
    sent[1].fail();
    await settle();
    expect(states()).toEqual([1, 1]);
    queue.save(1);
    queue.save(2);
    expect(states()).toEqual([1, 1, 1, 2]);
  });

  it('never retries a rejected save over a newer one', async () => {
    queue.save(1);
    queue.save(2);
    sent[0].fail();
    await settle();
    expect(states()).toEqual([1, 2]);
  });

  it('reports only the states the server took', async () => {
    queue.save(1);
    queue.save(2);
    sent[0].ok();
    await settle();
    expect(saved).toEqual([1]);
  });

  it('does not check while saves keep going', async () => {
    for (let i = 1; i <= 5; i++) {
      now += STALE_AFTER_MS;
      queue.save(i);
      sent[i - 1].ok();
      await settle();
    }
    expect(states()).toEqual([1, 2, 3, 4, 5]);
    expect(checks).toBe(0);
  });

  it('gives way to progress made elsewhere during a quiet spell', async () => {
    queue.start(100);
    now += STALE_AFTER_MS + 1;
    held = 120;
    queue.save(101);
    await settle();
    expect(states()).toEqual([]);
    expect(overtakenBy).toEqual([120]);

    queue.save(121);
    expect(states()).toEqual([121]);
  });

  it('saves after a quiet spell when nothing happened elsewhere', async () => {
    queue.start(100);
    now += STALE_AFTER_MS + 1;
    held = 100;
    queue.save(101);
    queue.save(102);
    await settle();
    expect(checks).toBe(1);
    expect(states()).toEqual([102]);
  });

  it('keeps the state when the check fails, and tries again later', async () => {
    held = 1;
    const broken = createSaveQueue<number>({
      send: async state => { saved.push(state); },
      isConnected: () => true,
      fetchSaved: async () => { if (++checks === 1) throw new Error('no answer'); return held; },
      rank: state => state,
      onSaved: () => undefined,
      onOvertaken: () => undefined,
    });
    now += STALE_AFTER_MS + 1;
    broken.save(2);
    await settle();
    expect(saved).toEqual([]);
    broken.flush();
    await settle();
    expect(saved).toEqual([2]);
  });

  it('refreshes an idle game only when it may be out of date', async () => {
    queue.start(100);
    held = 120;
    queue.refresh();
    await settle();
    expect(checks).toBe(0);

    now += STALE_AFTER_MS + 1;
    queue.refresh();
    await settle();
    expect(overtakenBy).toEqual([120]);
    expect(states()).toEqual([]);
  });
});
