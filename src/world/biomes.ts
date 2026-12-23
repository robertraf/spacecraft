/**
 * @fileoverview Look and feel of every planet in first person, plus how each
 * raw resource appears as a deposit.
 *
 * @module biomes
 */

export type TerrainShape = 'hills' | 'ridges' | 'dunes' | 'terraces';

export interface Liquid {
  level: number;
  deep: string;
  bright: string;
  /** `wade`: you sink a little. `solid`: you walk on it. `burn`: it throws you out. */
  contact: 'wade' | 'solid' | 'burn';
  opacity: number;
}

export interface Biome {
  seed: number;
  gravity: number;
  shape: TerrainShape;
  /** Peak terrain height in metres. */
  relief: number;
  liquid: Liquid | null;
  sky: { top: string; horizon: string; stars: number };
  fogDensity: number;
  sun: { color: string; intensity: number; direction: [number, number, number] };
  ambient: { sky: string; ground: string; intensity: number };
  /** Ground texture multipliers for low, high and steep terrain. */
  tint: { low: string; high: string; steep: string };
  particles: { color: string; size: number; count: number; velocity: [number, number, number]; glow: boolean };
  /** Chance that a cell holds a large, medium or small prop. */
  props: [number, number, number];
  /** Position and radius in the star system. */
  orbit: { position: [number, number, number]; radius: number; atmosphere: string };
}

export const BIOMES: Record<string, Biome> = {
  'terra-nova': {
    seed: 11,
    gravity: 8,
    shape: 'hills',
    relief: 26,
    liquid: { level: -3.2, deep: '#0d3b5c', bright: '#5fb4d6', contact: 'wade', opacity: 0.82 },
    sky: { top: '#1f4f96', horizon: '#b4cfe2', stars: 0.12 },
    fogDensity: 0.0042,
    sun: { color: '#fff0d8', intensity: 3.2, direction: [0.55, 0.62, -0.5] },
    ambient: { sky: '#a9cdf2', ground: '#5a5040', intensity: 1.1 },
    tint: { low: '#c3d2b8', high: '#ffffff', steep: '#a39a94' },
    particles: { color: '#ffffff', size: 0.035, count: 250, velocity: [1.6, -0.1, 0.6], glow: false },
    props: [0.4, 0.5, 0.5],
    orbit: { position: [1500, 40, -900], radius: 210, atmosphere: '#6fb4ff' },
  },
  volcanus: {
    seed: 23,
    gravity: 9,
    shape: 'ridges',
    relief: 38,
    liquid: { level: -2.4, deep: '#3d0a02', bright: '#ffb13d', contact: 'burn', opacity: 1 },
    sky: { top: '#1c0a0c', horizon: '#7a2e17', stars: 0.15 },
    fogDensity: 0.0075,
    sun: { color: '#ffb080', intensity: 2.6, direction: [-0.6, 0.45, -0.55] },
    ambient: { sky: '#c98d78', ground: '#6b3a26', intensity: 1.9 },
    tint: { low: '#ff9d7a', high: '#cfc6c4', steep: '#8d7f7f' },
    particles: { color: '#ff8a35', size: 0.06, count: 600, velocity: [0.7, 1.3, 0.3], glow: true },
    props: [0.45, 0.5, 0.45],
    orbit: { position: [-900, -60, -1100], radius: 180, atmosphere: '#ff6a3c' },
  },
  glacius: {
    seed: 37,
    gravity: 6,
    shape: 'dunes',
    relief: 30,
    liquid: { level: -2.6, deep: '#3f86ad', bright: '#d7f3ff', contact: 'solid', opacity: 0.95 },
    sky: { top: '#0b1c3a', horizon: '#9cc3d8', stars: 0.7 },
    fogDensity: 0.0068,
    sun: { color: '#dcecff', intensity: 2.7, direction: [0.7, 0.3, 0.4] },
    ambient: { sky: '#a7cdf0', ground: '#6e8aa3', intensity: 1.2 },
    tint: { low: '#cfe9f7', high: '#ffffff', steep: '#8fb0c9' },
    particles: { color: '#ffffff', size: 0.06, count: 1300, velocity: [3.4, -1.9, 1.2], glow: false },
    props: [0.4, 0.45, 0.45],
    orbit: { position: [2700, 180, 1500], radius: 190, atmosphere: '#c5ecff' },
  },
  verdantis: {
    seed: 53,
    gravity: 7.5,
    shape: 'hills',
    relief: 20,
    liquid: { level: -2.2, deep: '#0b4a45', bright: '#4fe0b0', contact: 'wade', opacity: 0.85 },
    sky: { top: '#12504f', horizon: '#a5cc92', stars: 0.1 },
    fogDensity: 0.0095,
    sun: { color: '#f4ffcf', intensity: 2.5, direction: [-0.45, 0.7, 0.4] },
    ambient: { sky: '#9ad9a5', ground: '#2a4a2c', intensity: 1.2 },
    tint: { low: '#a8d8a0', high: '#ffffff', steep: '#93886a' },
    particles: { color: '#b9ff7a', size: 0.05, count: 500, velocity: [0.25, 0.18, 0.2], glow: true },
    props: [0.95, 0.95, 0.9],
    orbit: { position: [-2300, 90, 1000], radius: 230, atmosphere: '#7dffa8' },
  },
  nebulon: {
    seed: 71,
    gravity: 3.4,
    shape: 'terraces',
    relief: 24,
    liquid: null,
    sky: { top: '#05030d', horizon: '#2b1746', stars: 1 },
    fogDensity: 0.0055,
    sun: { color: '#d9c4ff', intensity: 2.4, direction: [0.3, 0.5, -0.8] },
    ambient: { sky: '#7f62c4', ground: '#1a2b36', intensity: 2 },
    tint: { low: '#b7a8d8', high: '#ffffff', steep: '#75698f' },
    particles: { color: '#8ef0ff', size: 0.035, count: 300, velocity: [0.1, 0.08, -0.12], glow: true },
    props: [0.45, 0.5, 0.45],
    orbit: { position: [300, -220, 3300], radius: 260, atmosphere: '#b07cff' },
  },
};

export type DepositModel = 'ore-rock' | 'ore-crystal' | 'ore-organic' | 'ore-tech';

export interface DepositLook {
  model: DepositModel;
  color: string;
  /** Emissive strength. */
  glow: number;
  metalness: number;
}

export const DEPOSIT_LOOKS: Record<string, DepositLook> = {
  'iron-ore': { model: 'ore-rock', color: '#b5583a', glow: 0.15, metalness: 0.5 },
  stone: { model: 'ore-rock', color: '#a9a69f', glow: 0.05, metalness: 0 },
  'copper-ore': { model: 'ore-rock', color: '#e08a3c', glow: 0.2, metalness: 0.7 },
  coal: { model: 'ore-rock', color: '#22242a', glow: 0, metalness: 0.2 },
  'titanium-ore': { model: 'ore-rock', color: '#dfe8f2', glow: 0.2, metalness: 0.8 },
  sulfur: { model: 'ore-crystal', color: '#f2d21b', glow: 0.35, metalness: 0 },
  obsidian: { model: 'ore-crystal', color: '#33204d', glow: 0.25, metalness: 0.4 },
  diamond: { model: 'ore-crystal', color: '#a8f4ff', glow: 0.9, metalness: 0.1 },
  'ice-crystal': { model: 'ore-crystal', color: '#4da3ff', glow: 0.6, metalness: 0 },
  'frozen-gas': { model: 'ore-crystal', color: '#8df5dc', glow: 0.7, metalness: 0 },
  'bio-fiber': { model: 'ore-organic', color: '#55d66b', glow: 0.35, metalness: 0 },
  'alien-wood': { model: 'ore-organic', color: '#a8623d', glow: 0.1, metalness: 0 },
  nectar: { model: 'ore-organic', color: '#ffb52e', glow: 0.8, metalness: 0 },
  'circuit-board': { model: 'ore-tech', color: '#2fe08a', glow: 0.7, metalness: 0.4 },
  'nano-tube': { model: 'ore-tech', color: '#58b7ff', glow: 0.7, metalness: 0.6 },
  'plasma-cell': { model: 'ore-tech', color: '#d466ff', glow: 1.2, metalness: 0.2 },
};
