import { describe, expect, it } from 'vitest';
import { ITEMS, PLANETS, pickResource } from '../data/gameData';
import { BIOMES, DEPOSIT_LOOKS } from './biomes';
import { DEPOSIT_CELL, depositInCell, rareBonusAt } from './deposits';
import { hash, noise2 } from './noise';
import { TERRAIN_CELL, groundHeight, isFresh, latticeHeight, scrollGrid } from './terrain';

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

describe('scrolling a grid', () => {
  const size = 9;
  const valueAt = (x: number, z: number, part: number) => x * 100 + z * 10 + part;
  const fill = (grid: Float32Array, originX: number, originZ: number, wanted: (x: number, z: number) => boolean) => {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        if (!wanted(x, z)) continue;
        for (let part = 0; part < 2; part++) grid[(z * size + x) * 2 + part] = valueAt(originX + x, originZ + z, part);
      }
    }
  };

  it.each([[3, 0], [-3, 0], [0, 3], [0, -3], [3, -3], [-3, 3], [-2, -5], [9, 0], [0, -20]])(
    'by %i, %i and filling the fresh cells equals building it from scratch',
    (dx, dz) => {
      const scrolled = new Float32Array(size * size * 2);
      const rebuilt = new Float32Array(size * size * 2);
      fill(scrolled, 0, 0, () => true);
      scrollGrid(scrolled, size, 2, dx, dz);
      fill(scrolled, dx, dz, (x, z) => isFresh(size, x, z, dx, dz));
      fill(rebuilt, dx, dz, () => true);
      expect(scrolled).toEqual(rebuilt);
    },
  );
});

describe('noise', () => {
  /** The textbook version, which works out all four corners for every sample. */
  const reference = (seed: number, x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const corner = (cx: number, cy: number) => {
      const angle = hash(seed, ix + cx, iy + cy) * Math.PI * 2;
      return Math.cos(angle) * (x - ix - cx) + Math.sin(angle) * (y - iy - cy);
    };
    const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const mix = (a: number, b: number, t: number) => a * (1 - t) + b * t;
    const u = fade(x - ix);
    const v = fade(y - iy);
    return mix(mix(corner(0, 0), corner(1, 0), u), mix(corner(0, 1), corner(1, 1), u), v) * 1.5;
  };

  it('does not depend on which cells or seeds were read before', () => {
    // Steps under and over a cell, on both sides of zero, with two seeds interleaved.
    for (let i = -60; i < 60; i++) {
      for (const seed of [11, 112]) {
        for (const [x, y] of [[i * 0.3, i * -0.17], [i * 1.7, 4.2], [i * 0.3, i * -0.17]]) {
          expect(noise2(seed, x, y)).toBeCloseTo(reference(seed, x, y), 12);
        }
      }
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
