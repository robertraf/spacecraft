/**
 * @fileoverview Deterministic hashing and 2D gradient noise for world generation.
 *
 * @module noise
 */

/** Hashes integers into [0, 1). Same inputs always give the same value. */
export function hash(seed: number, x: number, y: number, salt = 0): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ x, 0xcc9e2d51);
  h = Math.imul((h ^ (h >>> 15)) + y, 0x1b873593);
  h = Math.imul(h ^ (h >>> 13) ^ salt, 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** The gradients at the four corners of one noise cell, as (x, y) pairs. */
interface CornerGradients {
  ix: number;
  iy: number;
  xy: Float64Array;
}

/**
 * The last cell read for each seed. Neighbouring samples nearly always share a
 * cell, and every octave has its own seed, so terrain rarely has to recompute one.
 */
const lastCell = new Map<number, CornerGradients>();

function cornerGradients(seed: number, ix: number, iy: number): Float64Array {
  let cell = lastCell.get(seed);
  if (cell === undefined) {
    cell = { ix: NaN, iy: NaN, xy: new Float64Array(8) };
    lastCell.set(seed, cell);
  }
  if (cell.ix !== ix || cell.iy !== iy) {
    cell.ix = ix;
    cell.iy = iy;
    for (let corner = 0; corner < 4; corner++) {
      const angle = hash(seed, ix + (corner & 1), iy + (corner >> 1)) * Math.PI * 2;
      cell.xy[corner * 2] = Math.cos(angle);
      cell.xy[corner * 2 + 1] = Math.sin(angle);
    }
  }
  return cell.xy;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Gradient noise, roughly in [-1, 1]. */
export function noise2(seed: number, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);
  const g = cornerGradients(seed, ix, iy);
  const top = (g[0] * fx + g[1] * fy) * (1 - u) + (g[2] * (fx - 1) + g[3] * fy) * u;
  const bottom = (g[4] * fx + g[5] * (fy - 1)) * (1 - u) + (g[6] * (fx - 1) + g[7] * (fy - 1)) * u;
  return (top * (1 - v) + bottom * v) * 1.5;
}

/** Fractal noise: `octaves` layers, each at double the frequency and half the height. */
export function fbm(seed: number, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise2(seed + i * 101, x * frequency, y * frequency);
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum;
}
