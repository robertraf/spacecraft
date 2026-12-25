import { describe, expect, it } from 'vitest';
import { ITEMS, RECIPES } from './gameData';
import { planGoal } from './recipeGoal';

const recipe = (id: string) => RECIPES.find(r => r.id === id)!;

describe('planGoal', () => {
  it('follows intermediate recipes down to resources and where to mine them', () => {
    const plan = planGoal(recipe('pickaxe'), {});

    expect(plan.resources).toEqual([
      { itemId: 'iron-ore', amount: 6, planetIds: ['terra-nova', 'volcanus'] },
      { itemId: 'coal', amount: 3, planetIds: ['terra-nova'] },
      { itemId: 'alien-wood', amount: 2, planetIds: ['verdantis'] },
    ]);
    expect(plan.crafts).toEqual([{ itemId: 'iron-bar', amount: 3 }]);
  });

  it('counts materials already in the hold only once', () => {
    // Steel needs 2 bars and 3 coal; the missing bar needs 2 ore and 1 coal.
    const plan = planGoal(recipe('steel'), { 'iron-bar': 1, 'iron-ore': 2, coal: 3 });

    expect(plan.resources).toEqual([{ itemId: 'coal', amount: 1, planetIds: ['terra-nova'] }]);
    expect(plan.crafts).toEqual([{ itemId: 'iron-bar', amount: 1 }]);
  });

  it('uses what is left over from recipes that make several items', () => {
    // 3 wires take two batches of 2, so 4 ore.
    const plan = planGoal(recipe('scanner'), { 'circuit-board': 1, 'ice-crystal': 1 });

    expect(plan.resources.map(r => [r.itemId, r.amount])).toEqual([['copper-ore', 4]]);
    expect(plan.crafts).toEqual([{ itemId: 'copper-wire', amount: 4 }]);
  });

  it('is empty once the recipe can be crafted', () => {
    expect(planGoal(recipe('pickaxe'), { 'iron-bar': 3, 'alien-wood': 2 })).toEqual({ resources: [], crafts: [] });
  });

  it('ends in minable resources for every recipe', () => {
    for (const r of RECIPES) {
      for (const { itemId, planetIds } of planGoal(r, {}).resources) {
        expect(ITEMS[itemId].type).toBe('resource');
        expect(planetIds.length).toBeGreaterThan(0);
      }
    }
  });
});
