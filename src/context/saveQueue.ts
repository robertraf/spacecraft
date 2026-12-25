/**
 * @fileoverview Decides which saves are worth sending to the backend.
 *
 * @module saveQueue
 */

/**
 * Sends each new state right away while connected. Convex replays every
 * mutation made offline, one by one, so only the newest state waits for the
 * connection to come back: a save holds the full state.
 *
 * Several saves may be under way at once on a slow network. Holding them back
 * would lose the newest one when the tab closes.
 */
export function createSaveQueue<T>(send: (state: T) => Promise<unknown>, isConnected: () => boolean) {
  let waiting: { state: T } | null = null;
  let sentCount = 0;
  /** The state the server holds, or null while that is uncertain. */
  let confirmed: string | null = null;

  /** Retries a rejected save once, unless a newer one is on its way. */
  const transmit = (state: T, key: string, canRetry: boolean) => {
    confirmed = null;
    const id = ++sentCount;
    send(state).then(
      () => { if (id === sentCount) confirmed = key; },
      error => {
        console.error('Failed to save game state:', error);
        if (canRetry && id === sentCount) transmit(state, key, false);
      },
    );
  };

  /** Sends the waiting state. `force` leaves it with Convex even when offline. */
  const flush = (force = false) => {
    if (!waiting || !(force || isConnected())) return;
    const { state } = waiting;
    waiting = null;
    const key = JSON.stringify(state);
    if (key !== confirmed) transmit(state, key, true);
  };

  return {
    save(state: T) {
      waiting = { state };
      flush();
    },
    flush,
  };
}
