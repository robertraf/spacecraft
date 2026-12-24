/**
 * @fileoverview Endless terrain as a pure function of position.
 *
 * Walking, scenery and the rendered mesh all read the same height lattice, so
 * nothing floats above or sinks into the ground.
 *
 * @module terrain
 */

import type { Biome } from './biomes';
import { fbm, noise2 } from './noise';

/** Distance between height samples (m). */
export const TERRAIN_CELL = 2.5;

/** The ship lands at the origin, on a flat pad of this radius. */
const PAD_RADIUS = 11;
const PAD_BLEND = 24;

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function shapeHeight(biome: Biome, x: number, z: number): number {
  const { seed, relief, shape } = biome;
  const base = fbm(seed, x / 150, z / 150, 5);
  const detail = fbm(seed + 7, x / 22, z / 22, 2) * 1.4;
  switch (shape) {
    case 'hills':
      return base * relief + detail;
    case 'ridges': {
      const ridge = 1 - Math.abs(noise2(seed + 3, x / 95, z / 95));
      return base * relief * 0.7 + (ridge * ridge - 0.55) * relief * 0.45 + detail;
    }
    case 'dunes': {
      const bend = noise2(seed + 5, x / 80, z / 80) * 2.5;
      return base * relief + Math.sin(x / 17 + bend) * 1.5 + detail * 0.4;
    }
    case 'terraces': {
      const raw = (base * relief) / 4;
      const step = Math.floor(raw);
      return (step + smoothstep(0.9, 1, raw - step)) * 4 + detail * 0.1;
    }
  }
}

/** Height at a lattice point, with the landing pad flattened. */
export function latticeHeight(biome: Biome, x: number, z: number): number {
  const height = shapeHeight(biome, x, z);
  const blend = smoothstep(PAD_RADIUS, PAD_BLEND, Math.hypot(x, z));
  return height * blend + 0.4 * (1 - blend);
}

/**
 * Scrolls a square grid in place, so that cell (x, z) receives what was at
 * (x + dx, z + dz). Cells with no source keep stale values: see {@link isFresh}.
 */
export function scrollGrid(grid: Float32Array, size: number, stride: number, dx: number, dz: number): void {
  const columns = size - Math.abs(dx);
  const rows = size - Math.abs(dz);
  if (columns <= 0 || rows <= 0) return;
  const to = Math.max(0, -dx);
  const from = Math.max(0, dx);
  for (let i = 0; i < rows; i++) {
    // Rows move in the order that never overwrites one still to be read.
    const z = dz >= 0 ? i : size - 1 - i;
    const source = ((z + dz) * size + from) * stride;
    grid.copyWithin((z * size + to) * stride, source, source + columns * stride);
  }
}

/** Whether a cell had no source in the same scroll, and must be filled in. */
export function isFresh(size: number, x: number, z: number, dx: number, dz: number): boolean {
  return x + dx < 0 || x + dx >= size || z + dz < 0 || z + dz >= size;
}

/** Ground height anywhere, following the same triangles that are drawn. */
export function groundHeight(biome: Biome, x: number, z: number): number {
  const ix = Math.floor(x / TERRAIN_CELL);
  const iz = Math.floor(z / TERRAIN_CELL);
  const fx = x / TERRAIN_CELL - ix;
  const fz = z / TERRAIN_CELL - iz;
  const at = (cx: number, cz: number) => latticeHeight(biome, (ix + cx) * TERRAIN_CELL, (iz + cz) * TERRAIN_CELL);
  const right = at(1, 0);
  const near = at(0, 1);
  if (fx + fz <= 1) {
    const corner = at(0, 0);
    return corner + (right - corner) * fx + (near - corner) * fz;
  }
  const corner = at(1, 1);
  return corner + (near - corner) * (1 - fx) + (right - corner) * (1 - fz);
}
