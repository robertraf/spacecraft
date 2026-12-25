import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaveQueue } from './saveQueue';

/** Lets the promise callbacks of a settled save run. */
const settle = () => new Promise(resolve => setTimeout(resolve));

describe('save queue', () => {
  let online: boolean;
  let sent: { state: number; ok: () => void; fail: () => void }[];
  let queue: ReturnType<typeof createSaveQueue<number>>;
  const states = () => sent.map(save => save.state);

  beforeEach(() => {
    online = true;
    sent = [];
    queue = createSaveQueue<number>(
      state => new Promise<void>((ok, no) => sent.push({ state, ok, fail: () => no(new Error('rejected')) })),
      () => online,
    );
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

  it('hands the waiting state over when forced', () => {
    online = false;
    queue.save(1);
    queue.flush(true);
    expect(states()).toEqual([1]);
  });
});
