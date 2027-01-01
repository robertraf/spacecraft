/**
 * @fileoverview Best battle score, kept on this device only.
 *
 * @module battleScore
 */

const STORAGE_KEY = 'spacecraft.battleBest';

export function loadBestScore(): number {
  return Number(localStorage.getItem(STORAGE_KEY)) || 0;
}

export function keepBestScore(score: number): void {
  if (score > loadBestScore()) localStorage.setItem(STORAGE_KEY, String(score));
}
