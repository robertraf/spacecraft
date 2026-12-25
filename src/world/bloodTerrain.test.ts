import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { BIOMES } from './biomes';
import { fillBlock, fillFresh, initBloodTerrain, setTerrainEngine, terrainEngine } from './bloodTerrain';
import { TERRAIN_CELL, scrollGrid } from './terrain';

beforeAll(() => initBloodTerrain(readFileSync(new URL('./terrain.wasm', import.meta.url))));

describe('terrain in Blood', () => {
  const size = 227;

  it.each(Object.keys(BIOMES))('%s has the same heights as TypeScript', id => {
    for (const [x, z] of [[-282.5, -282.5], [4000, -9000]]) {
      const blood = new Float32Array(size * size);
      const typescript = new Float32Array(size * size);
      fillBlock('blood', BIOMES[id], blood, size, 0, 0, size, size, x, z);
      fillBlock('typescript', BIOMES[id], typescript, size, 0, 0, size, size, x, z);
      const worst = blood.reduce((most, h, i) => Math.max(most, Math.abs(h - typescript[i])), 0);
      expect(worst).toBeLessThan(1e-4);
      expect(Math.max(...blood)).toBeGreaterThan(1);
    }
  });

  it.each([[20, 0], [-20, 0], [0, 20], [0, -20], [20, -20], [-20, 20], [size, size], [300, 0]])(
    'scrolling by %i, %i equals building the grid from scratch',
    (dx, dz) => {
      setTerrainEngine('blood');
      expect(terrainEngine()).toBe('blood');
      const biome = BIOMES.volcanus;
      const scrolled = new Float32Array(size * size);
      const rebuilt = new Float32Array(size * size);
      fillFresh(biome, scrolled, size, size, size, 0, 0);
      scrollGrid(scrolled, size, 1, dx, dz);
      const x = dx * TERRAIN_CELL;
      const z = dz * TERRAIN_CELL;
      fillFresh(biome, scrolled, size, dx, dz, x, z);
      fillBlock('blood', biome, rebuilt, size, 0, 0, size, size, x, z);
      expect(scrolled).toEqual(rebuilt);
    },
  );
});
