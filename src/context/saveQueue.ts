/**
 * @fileoverview Decides which saves are worth sending to the backend, and
 * which would undo progress made somewhere else.
 *
 * @module saveQueue
 */

/** After this long without news, another tab or device may have saved. */
export const STALE_AFTER_MS = 30_000;

interface SaveQueueOptions<T> {
  send: (state: T) => Promise<unknown>;
  isConnected: () => boolean;
  /** Asks the backend for the state it holds. */
  fetchSaved: () => Promise<T | null>;
  /** How far a state has come. The furthest one wins. */
  rank: (state: T) => number;
  onSaved: (state: T) => void;
  /** The backend is ahead: whatever was not sent is dropped for `saved`. */
  onOvertaken: (saved: T) => void;
}

/**
 * Sends each new state right away while connected. Convex replays every
 * mutation made offline, one by one, so only the newest state waits for the
 * connection to come back: a save holds the full state.
 *
 * Several saves may be under way at once on a slow network. Holding them back
 * would delay them for no gain.
 *
 * After a quiet spell the first save waits for a look at what the backend
 * holds, because a save replaces all of it.
 */
export function createSaveQueue<T>({ send, isConnected, fetchSaved, rank, onSaved, onOvertaken }: SaveQueueOptions<T>) {
  let latest: T | null = null;
  let isWaiting = false;
  let sentCount = 0;
  /** The state the server holds, or null while that is uncertain. */
  let confirmed: string | null = null;
  let lastNews = Date.now();
  let isChecking = false;

  const isStale = () => Date.now() - lastNews > STALE_AFTER_MS;

  /** Retries a rejected save once, unless a newer one is on its way. */
  const transmit = (state: T, key: string, canRetry: boolean) => {
    confirmed = null;
    const id = ++sentCount;
    send(state).then(
      () => {
        lastNews = Date.now();
        if (id === sentCount) confirmed = key;
        onSaved(state);
      },
      error => {
        console.error('Failed to save game state:', error);
        if (canRetry && id === sentCount) transmit(state, key, false);
      },
    );
  };

  const check = async () => {
    if (isChecking || latest === null) return;
    isChecking = true;
    try {
      const saved = await fetchSaved();
      lastNews = Date.now();
      if (saved !== null && rank(saved) > rank(latest)) {
        latest = saved;
        isWaiting = false;
        onOvertaken(saved);
      }
    } catch (error) {
      // The state keeps waiting; the next save or reconnection tries again.
      console.error('Failed to check the saved game:', error);
      return;
    } finally {
      isChecking = false;
    }
    flush();
  };

  /** Sends the waiting state, if there is one and it is safe to. */
  const flush = () => {
    if (!isWaiting || latest === null || isChecking || !isConnected()) return;
    if (isStale()) {
      void check();
      return;
    }
    isWaiting = false;
    const key = JSON.stringify(latest);
    if (key !== confirmed) transmit(latest, key, true);
  };

  return {
    /** Sets the state the game opened with, just read from the backend. */
    start(state: T) {
      latest = state;
      lastNews = Date.now();
    },
    save(state: T) {
      latest = state;
      isWaiting = true;
      flush();
    },
    flush,
    /** Looks for newer progress if there has been no news for a while. */
    refresh() {
      if (isStale() && isConnected()) void check();
    },
  };
}
