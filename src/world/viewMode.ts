/**
 * @fileoverview Remembers whether the player uses the first-person world or
 * the classic tabbed view.
 *
 * @module viewMode
 */

export type ViewMode = 'world' | 'classic';

const STORAGE_KEY = 'spacecraft.view';

export function loadViewMode(): ViewMode {
  return localStorage.getItem(STORAGE_KEY) === 'classic' ? 'classic' : 'world';
}

export function saveViewMode(mode: ViewMode): void {
  localStorage.setItem(STORAGE_KEY, mode);
}

export function supportsWorld(): boolean {
  const context = document.createElement('canvas').getContext('webgl2');
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return context !== null;
}
