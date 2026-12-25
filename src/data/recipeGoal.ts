/**
 * @fileoverview Works out what is left to do for the recipe the player pinned,
 * following recipes down to the resources that come out of the ground.
 *
 * @module recipeGoal
 */

import { PLANETS, RECIPES, type Recipe } from './gameData';

export interface MissingResource {
  itemId: string;
  amount: number;
  /** Planets where it can be mined. */
  planetIds: string[];
}

export interface GoalPlan {
  /** Resources still to be mined. */
  resources: MissingResource[];
  /** Intermediate items to craft first, in an order that works. */
  crafts: { itemId: string; amount: number }[];
}

const RECIPE_BY_OUTPUT = new Map(RECIPES.map(recipe => [recipe.output, recipe]));

export function planGoal(recipe: Recipe, inventory: Record<string, number>): GoalPlan {
  const stock = { ...inventory };
  const mined = new Map<string, number>();
  const crafted = new Map<string, number>();

  const require = (itemId: string, amount: number): void => {
    const used = Math.min(stock[itemId] ?? 0, amount);
    stock[itemId] = (stock[itemId] ?? 0) - used;
    const missing = amount - used;
    if (missing === 0) return;

    const source = RECIPE_BY_OUTPUT.get(itemId);
    if (!source) {
      mined.set(itemId, (mined.get(itemId) ?? 0) + missing);
      return;
    }
    const batches = Math.ceil(missing / source.amount);
    for (const [input, each] of Object.entries(source.inputs)) require(input, each * batches);
    const made = batches * source.amount;
    stock[itemId] += made - missing;
    crafted.set(itemId, (crafted.get(itemId) ?? 0) + made);
  };

  for (const [itemId, amount] of Object.entries(recipe.inputs)) require(itemId, amount);

  return {
    resources: [...mined].map(([itemId, amount]) => ({
      itemId,
      amount,
      planetIds: PLANETS.filter(planet => planet.resources.includes(itemId)).map(planet => planet.id),
    })),
    crafts: [...crafted].map(([itemId, amount]) => ({ itemId, amount })),
  };
}

const STORAGE_KEY = 'spacecraft.goal';

export function loadGoal(): string | null {
  const id = localStorage.getItem(STORAGE_KEY);
  return RECIPES.some(recipe => recipe.id === id) ? id : null;
}

export function saveGoal(recipeId: string | null): void {
  if (recipeId) localStorage.setItem(STORAGE_KEY, recipeId);
  else localStorage.removeItem(STORAGE_KEY);
}
