import { describe, expect, it } from 'vitest';
import { INVENTORY_SIZE, RECIPES } from '../data/gameData';
import { __testUtils } from './GameContext';

const { initialState, gameReducer } = __testUtils;

describe('GameContext reducer', () => {
  it('sanitizes unknown saved items when loading state', () => {
    const next = gameReducer(initialState, {
      type: 'LOAD_SAVED',
      payload: {
        currentPlanetId: 'terra-nova',
        discoveredPlanets: ['terra-nova', 'glacius'],
        inventory: { 'iron-ore': 2, 'not-real-item': 99 },
        equipment: ['scanner', 'not-real-item'],
        craftedItems: ['scanner', 'not-real-item'],
        stats: { itemsMined: 10, itemsCrafted: 2, planetsVisited: 2 },
      },
    });

    expect(next.inventory).toEqual({ 'iron-ore': 2 });
    expect(next.equipment).toEqual(['scanner']);
    expect(next.craftedItems).toEqual(['scanner']);
    expect(next.log[0]?.key).toBe('log.welcomeBack');
  });

  it('crafts recipe consuming inputs and updating stats', () => {
    const recipe = RECIPES.find((r) => r.id === 'smelt-iron');
    expect(recipe).toBeDefined();

    const withMaterials = {
      ...initialState,
      inventory: { 'iron-ore': 2, coal: 1 },
      craftedItems: [],
    };

    const next = gameReducer(withMaterials, {
      type: 'CRAFT',
      payload: recipe!,
    });

    expect(next.inventory).toEqual({ 'iron-bar': 1 });
    expect(next.craftedItems).toContain('iron-bar');
    expect(next.stats.itemsCrafted).toBe(initialState.stats.itemsCrafted + 1);
    expect(next.log[0]?.key).toBe('log.crafted');
  });

  it('keeps the pinned recipe until that recipe is crafted', () => {
    const craft = (id: string) => ({ type: 'CRAFT' as const, payload: RECIPES.find((r) => r.id === id)! });
    const pinned = gameReducer(
      { ...initialState, inventory: { 'copper-ore': 2, 'iron-ore': 2, coal: 1 } },
      { type: 'SET_GOAL', payload: 'smelt-iron' },
    );

    const other = gameReducer(pinned, craft('wire-copper'));
    expect(other.goalRecipeId).toBe('smelt-iron');
    expect(gameReducer(other, craft('smelt-iron')).goalRecipeId).toBeNull();
  });

  it('discards several items at once and brings them all back', () => {
    const start = { ...initialState, inventory: { coal: 5, 'iron-ore': 3, diamond: 1 } };

    const first = gameReducer(start, { type: 'DISCARD', payload: { coal: 4, 'iron-ore': 3 } });
    expect(first.inventory).toEqual({ coal: 1, diamond: 1 });

    const second = gameReducer(first, { type: 'DISCARD', payload: { coal: 1 } });
    const undone = gameReducer(second, { type: 'UNDO_DISCARD' });
    expect(undone.inventory).toEqual(start.inventory);
    expect(gameReducer(undone, { type: 'UNDO_DISCARD' })).toBe(undone);
  });

  it('never discards, or gives back, more than there was', () => {
    const start = { ...initialState, inventory: { coal: 2 } };

    const next = gameReducer(start, { type: 'DISCARD', payload: { coal: 9, diamond: 1 } });
    expect(next.inventory).toEqual({});
    expect(gameReducer(next, { type: 'UNDO_DISCARD' }).inventory).toEqual({ coal: 2 });
  });

  it('keeps the discarded items on offer when there is no room for them', () => {
    const full = { ...initialState, inventory: { stone: 39 }, discarded: { coal: 2 } };

    const next = gameReducer(full, { type: 'UNDO_DISCARD' });
    expect(next.inventory).toEqual({ stone: 39 });
    expect(next.discarded).toEqual({ coal: 2 });
    expect(next.log[0]?.key).toBe('log.noRoomToRestore');
  });

  it('adds battle rewards and increments mined stats', () => {
    const rewards = [
      { itemId: 'iron-ore', amount: 2 },
      { itemId: 'coal', amount: 1 },
    ];

    const next = gameReducer(initialState, {
      type: 'BATTLE_REWARDS',
      payload: rewards,
    });

    expect(next.inventory).toEqual({ 'iron-ore': 2, coal: 1 });
    expect(next.stats.itemsMined).toBe(initialState.stats.itemsMined + 3);
    expect(next.log[0]?.key).toBe('log.battleRewards');
  });

  it('says which battle rewards did not fit, and does not count them', () => {
    const almostFull = { ...initialState, inventory: { stone: INVENTORY_SIZE - 1 } };

    const next = gameReducer(almostFull, {
      type: 'BATTLE_REWARDS',
      payload: [{ itemId: 'coal', amount: 1 }, { itemId: 'iron-ore', amount: 2 }],
    });

    expect(next.inventory).toEqual({ stone: INVENTORY_SIZE - 1, coal: 1 });
    expect(next.stats.itemsMined).toBe(initialState.stats.itemsMined + 1);
    expect(next.log.slice(0, 2).map(entry => entry.key)).toEqual(['log.battleRewardsLost', 'log.battleRewards']);
  });

  it('applies a hazard by stopping the dig and removing lost cargo', () => {
    const mining = { ...initialState, isMining: true, inventory: { coal: 3, diamond: 1 } };

    const next = gameReducer(mining, {
      type: 'HAZARD',
      payload: { hazard: { id: 'eruption', emoji: '🌋' }, lost: { coal: 2, diamond: 1 } },
    });

    expect(next.isMining).toBe(false);
    expect(next.inventory).toEqual({ coal: 1 });
    expect(next.log[0]?.key).toBe('log.hazardHit');
  });
});
