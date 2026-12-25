/**
 * @fileoverview Keeps progress on this device until the backend has it, and
 * carries it from an anonymous player to the account they create.
 *
 * @module progressStore
 */

export interface SavedProgress {
  currentPlanetId: string;
  discoveredPlanets: string[];
  inventory: Record<string, number>;
  equipment: string[];
  craftedItems: string[];
  stats: { itemsMined: number; itemsCrafted: number; planetsVisited: number };
}

interface Handoff {
  /** The player who is about to sign in as someone else. */
  from: string;
  progress: SavedProgress;
}

const UNSAVED_KEY = 'spacecraft.unsaved.';
const HANDOFF_KEY = 'spacecraft.handoff';

/** How far a game has come. These counters only ever grow. */
export function progressRank({ stats }: SavedProgress): number {
  return stats.itemsMined + stats.itemsCrafted + stats.planetsVisited;
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    // Storage is full or blocked. The backend still gets the save.
    console.warn('Could not keep progress on this device', error);
  }
}

/** Keeps progress the backend does not have yet, unless another tab got further. */
export function keepUnsaved(userId: string, progress: SavedProgress): void {
  const kept = read<SavedProgress>(UNSAVED_KEY + userId);
  if (kept && progressRank(kept) > progressRank(progress)) return;
  write(UNSAVED_KEY + userId, progress);
}

/** Drops what was kept, now that the backend has got as far as `saved`. */
export function forgetUnsaved(userId: string, saved: SavedProgress): void {
  const kept = read<SavedProgress>(UNSAVED_KEY + userId);
  if (!kept) return;
  const isNewer = progressRank(kept) === progressRank(saved)
    ? JSON.stringify(kept) !== JSON.stringify(saved)
    : progressRank(kept) > progressRank(saved);
  if (!isNewer) localStorage.removeItem(UNSAVED_KEY + userId);
}

/** Leaves progress for the account the player is signing in to. */
export function beginHandoff(from: string, progress: SavedProgress): void {
  write(HANDOFF_KEY, { from, progress } satisfies Handoff);
}

export function cancelHandoff(): void {
  localStorage.removeItem(HANDOFF_KEY);
}

/**
 * Picks the game to open with. Progress from before signing in is only for an
 * account that has none of its own.
 */
export function chooseProgress(
  userId: string,
  saved: SavedProgress | null,
): { progress: SavedProgress | null; isSaved: boolean } {
  const unsaved = read<SavedProgress>(UNSAVED_KEY + userId);
  if (unsaved && (!saved || progressRank(unsaved) >= progressRank(saved))) {
    return { progress: unsaved, isSaved: false };
  }
  if (saved) return { progress: saved, isSaved: true };

  const handoff = read<Handoff>(HANDOFF_KEY);
  if (handoff && handoff.from !== userId) return { progress: handoff.progress, isSaved: false };
  return { progress: null, isSaved: true };
}
