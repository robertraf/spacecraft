/**
 * @fileoverview EXPERIMENT: fills the terrain height grid with a WebAssembly
 * module written in Blood (`blood/terrain/`), or with the TypeScript version.
 *
 * @module bloodTerrain
 */

import wasmUrl from './terrain.wasm?url';
import type { Biome, TerrainShape } from './biomes';
import { TERRAIN_CELL, latticeHeight } from './terrain';

export type TerrainEngine = 'blood' | 'typescript';

/** Position in this list is the shape number that `terrain.blood` expects. */
const SHAPES: TerrainShape[] = ['hills', 'ridges', 'dunes', 'terraces'];

interface TerrainModule {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, align: number): number;
  terrain_fill(
    out: number, length: number, cols: number, rows: number,
    shape: number, seed: number, relief: number, x: number, z: number,
  ): void;
  __wasm_call_ctors?(): void;
}

let blood: { module: TerrainModule; pointer: number; capacity: number } | null = null;
let loading: Promise<void> | null = null;
let wanted: TerrainEngine = 'blood';

/** Largest block asked for: the whole 227 x 227 grid. */
const MAX_SAMPLES = 227 * 227;

export async function initBloodTerrain(bytes: BufferSource): Promise<void> {
  const { instance } = await WebAssembly.instantiate(bytes);
  const module = instance.exports as unknown as TerrainModule;
  module.__wasm_call_ctors?.();
  const pointer = module.blood_alloc(MAX_SAMPLES * 4, 16) >>> 0;
  if (pointer === 0) throw new Error('Blood could not allocate the height buffer');
  blood = { module, pointer, capacity: MAX_SAMPLES };
}

/** Loads the module once. If it fails, the game keeps the TypeScript terrain. */
export function loadBloodTerrain(): Promise<void> {
  loading ??= fetch(wasmUrl)
    .then(response => response.arrayBuffer())
    .then(initBloodTerrain)
    .catch(error => console.warn('Blood terrain is unavailable, using TypeScript', error));
  return loading;
}

/** The engine in use, which is TypeScript whenever the Blood module is missing. */
export function terrainEngine(): TerrainEngine {
  return blood ? wanted : 'typescript';
}

export function setTerrainEngine(engine: TerrainEngine): void {
  wanted = engine;
}

/** Fills a block of `grid`, whose cell (0, 0) is at (originX, originZ) in the world. */
export function fillBlock(
  engine: TerrainEngine, biome: Biome, grid: Float32Array, size: number,
  left: number, top: number, cols: number, rows: number, originX: number, originZ: number,
): void {
  const x0 = originX + left * TERRAIN_CELL;
  const z0 = originZ + top * TERRAIN_CELL;
  if (engine === 'blood' && blood && cols * rows <= blood.capacity) {
    const { module, pointer } = blood;
    module.terrain_fill(pointer, cols * rows, cols, rows, SHAPES.indexOf(biome.shape), biome.seed, biome.relief, x0, z0);
    // Read the memory after the call: a view taken earlier dies if the module grows it.
    const block = new Float32Array(module.memory.buffer, pointer, cols * rows);
    for (let z = 0; z < rows; z++) grid.set(block.subarray(z * cols, (z + 1) * cols), (top + z) * size + left);
    return;
  }
  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < cols; x++) {
      grid[(top + z) * size + left + x] = latticeHeight(biome, x0 + x * TERRAIN_CELL, z0 + z * TERRAIN_CELL);
    }
  }
}

/** Fills the cells that `scrollGrid` by (dx, dz) left without a source. */
export function fillFresh(
  biome: Biome, grid: Float32Array, size: number, dx: number, dz: number, originX: number, originZ: number,
): void {
  const engine = terrainEngine();
  const cols = Math.min(size, Math.abs(dx));
  const rows = Math.min(size, Math.abs(dz));
  if (rows > 0) fillBlock(engine, biome, grid, size, 0, dz > 0 ? size - rows : 0, size, rows, originX, originZ);
  // The new rows already cover their part of the new columns.
  if (cols > 0 && rows < size) {
    fillBlock(engine, biome, grid, size, dx > 0 ? size - cols : 0, dz > 0 ? 0 : rows, cols, size - rows, originX, originZ);
  }
}
