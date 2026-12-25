import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userIdFromToken } from './authUser';
import {
  beginHandoff,
  cancelHandoff,
  chooseProgress,
  forgetUnsaved,
  keepUnsaved,
  type SavedProgress,
} from './progressStore';

const mined = (itemsMined: number, equipment: string[] = []): SavedProgress => ({
  currentPlanetId: 'terra-nova',
  discoveredPlanets: ['terra-nova'],
  inventory: { iron: itemsMined },
  equipment,
  craftedItems: [],
  stats: { itemsMined, itemsCrafted: 0, planetsVisited: 1 },
});

describe('progress store', () => {
  let stored: Map<string, string>;

  beforeEach(() => {
    stored = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts a new player with nothing', () => {
    expect(chooseProgress('ann', null)).toEqual({ progress: null, isSaved: true });
  });

  it('opens with progress that never reached the backend', () => {
    keepUnsaved('ann', mined(12));
    expect(chooseProgress('ann', mined(10))).toEqual({ progress: mined(12), isSaved: false });
    expect(chooseProgress('ann', null)).toEqual({ progress: mined(12), isSaved: false });
  });

  it('prefers the backend once another device got further', () => {
    keepUnsaved('ann', mined(12));
    expect(chooseProgress('ann', mined(20))).toEqual({ progress: mined(20), isSaved: true });
  });

  it('keeps unsaved progress apart for each player', () => {
    keepUnsaved('ann', mined(12));
    expect(chooseProgress('bob', null).progress).toBeNull();
  });

  it('does not let a tab that is behind replace what another one kept', () => {
    keepUnsaved('ann', mined(12));
    keepUnsaved('ann', mined(5));
    expect(chooseProgress('ann', null).progress).toEqual(mined(12));
  });

  it('forgets only what the backend has', () => {
    keepUnsaved('ann', mined(12, ['scanner']));
    forgetUnsaved('ann', mined(11));
    forgetUnsaved('ann', mined(12));
    expect(chooseProgress('ann', mined(12)).progress).toEqual(mined(12, ['scanner']));

    forgetUnsaved('ann', mined(12, ['scanner']));
    expect(stored.size).toBe(0);
  });

  it('carries an anonymous game over to a new account', () => {
    beginHandoff('anonymous', mined(12));
    expect(chooseProgress('ann', null)).toEqual({ progress: mined(12), isSaved: false });
  });

  it('never replaces the game of an existing account', () => {
    beginHandoff('anonymous', mined(12));
    expect(chooseProgress('ann', mined(3))).toEqual({ progress: mined(3), isSaved: true });
  });

  it('ignores a sign-in that was called off', () => {
    beginHandoff('anonymous', mined(12));
    expect(chooseProgress('anonymous', null).progress).toBeNull();
    cancelHandoff();
    expect(chooseProgress('ann', null).progress).toBeNull();
  });

  it('plays on when storage is full or damaged', () => {
    stored.set('spacecraft.unsaved.ann', '{oops');
    expect(chooseProgress('ann', mined(3)).progress).toEqual(mined(3));

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    expect(() => keepUnsaved('ann', mined(1))).not.toThrow();
  });
});

describe('userIdFromToken', () => {
  it('reads the user, not the session', () => {
    const claims = Buffer.from(JSON.stringify({ sub: 'user1|session1', x: '~~~???' })).toString('base64url');
    expect(userIdFromToken(`header.${claims}.signature`)).toBe('user1');
  });
});
