import { describe, expect, it } from 'vitest';
import { ITEMS, PLANETS, pickResource } from '../data/gameData';
import { BIOMES, DEPOSIT_LOOKS } from './biomes';
import { DEPOSIT_CELL, depositInCell, rareBonusAt } from './deposits';
import { TERRAIN_CELL, groundHeight, latticeHeight } from './terrain';

function depositsAround(planetId: string, radius: number, hasScanner = false) {
  const planet = PLANETS.find(p => p.id === planetId)!;
  const found = [];
  for (let cx = -radius; cx < radius; cx++) {
    for (let cz = -radius; cz < radius; cz++) {
      const deposit = depositInCell(planet, BIOMES[planetId], cx, cz, 0, hasScanner);
      if (deposit) found.push(deposit);
    }
  }
  return found;
}

describe('world data', () => {
  it('has a biome for every planet and a look for everything they yield', () => {
    for (const planet of PLANETS) {
      expect(BIOMES[planet.id]).toBeDefined();
      for (const resource of planet.resources) expect(DEPOSIT_LOOKS[resource]).toBeDefined();
    }
  });
});

describe('terrain', () => {
  it.each(PLANETS.map(p => p.id))('%s has a dry, flat landing pad', id => {
    const biome = BIOMES[id];
    const heights = [[0, 0], [7, 0], [0, 7], [-7, 0], [0, -7]].map(([x, z]) => groundHeight(biome, x, z));
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.05);
    expect(heights[0]).toBeGreaterThan(biome.liquid?.level ?? -Infinity);
  });

  it('is continuous across cell borders and matches the lattice', () => {
    const biome = BIOMES.volcanus;
    for (let i = 20; i < 60; i++) {
      const x = i * TERRAIN_CELL;
      const z = 13 * TERRAIN_CELL;
      expect(groundHeight(biome, x, z)).toBeCloseTo(latticeHeight(biome, x, z), 5);
      expect(Math.abs(groundHeight(biome, x - 1e-4, z + 1) - groundHeight(biome, x + 1e-4, z + 1))).toBeLessThan(0.01);
    }
  });
});

describe('deposits', () => {
  it.each(PLANETS.map(p => p.id))('%s only yields its own resources, clear of ship and liquid', id => {
    const planet = PLANETS.find(p => p.id === id)!;
    const deposits = depositsAround(id, 15);
    expect(deposits.length).toBeGreaterThan(60);
    for (const d of deposits) {
      expect(planet.resources).toContain(d.resourceId);
      expect(Math.hypot(d.x, d.z)).toBeGreaterThanOrEqual(13);
      expect(d.y).toBeGreaterThan(BIOMES[id].liquid?.level ?? -Infinity);
    }
    expect(new Set(deposits.map(d => d.resourceId)).size).toBe(planet.resources.length);
  });

  it.each(PLANETS.map(p => p.id))('%s has something to mine within a short walk', id => {
    const near = depositsAround(id, 4).filter(d => Math.hypot(d.x, d.z) < 3 * DEPOSIT_CELL);
    expect(near.length).toBeGreaterThan(3);
  });

  it('is stable for a generation and changes with the next one', () => {
    const planet = PLANETS[0];
    const layout = (generation: number) =>
      Array.from({ length: 40 }, (_, i) => depositInCell(planet, BIOMES[planet.id], i, 5, generation, false));
    expect(layout(0)).toEqual(layout(0));
    expect(layout(0)).not.toEqual(layout(1));
  });

  it('rewards walking away from the ship and carrying a scanner with more rares', () => {
    expect(rareBonusAt(0, 0)).toBe(1);
    expect(rareBonusAt(5000, 0)).toBe(3);
    const rares = (hasScanner: boolean) =>
      depositsAround('volcanus', 15, hasScanner).filter(d => ITEMS[d.resourceId].rarity === 'rare').length;
    expect(rares(true)).toBeGreaterThan(rares(false));
  });
});

describe('pickResource', () => {
  it('follows the rarity weights', () => {
    const resources = ['obsidian', 'diamond', 'iron-ore']; // 25, 5, 50
    const pick = (roll: number) => pickResource(resources, { hasScanner: false, roll });
    expect(pick(0.1)).toBe('obsidian');
    expect(pick(0.35)).toBe('diamond');
    expect(pick(0.9)).toBe('iron-ore');
  });
});
