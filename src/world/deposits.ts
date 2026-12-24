/**
 * @fileoverview Where mineable deposits are and what they hold.
 *
 * Every planet is split into square cells. A cell always gives the same
 * deposit for the same generation, so nothing has to be stored to walk away
 * and come back.
 *
 * @module deposits
 */

import { ITEMS, pickResource, type Planet } from '../data/gameData';
import type { Biome } from './biomes';
import { hash } from './noise';
import { groundHeight } from './terrain';

export const DEPOSIT_CELL = 16;
export const DEPOSIT_CHANCE = 0.42;

/** A mined-out cell grows a new deposit after this long. */
export const DEPOSIT_RESPAWN_MS = 120_000;

/** Radius around the ship that stays free of deposits. */
const SHIP_CLEARANCE = 13;

/** Every new arrival finds one deposit straight ahead. */
const GUARANTEED_CELL = { x: 0, z: -2 };

/** Rare finds get likelier with distance from the ship, up to this factor. */
const MAX_DISTANCE_BONUS = 3;
const DISTANCE_PER_BONUS = 150;

export interface Deposit {
  key: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
  scale: number;
  resourceId: string;
  /** Digs left before it shatters. */
  charges: number;
  maxCharges: number;
}

export function rareBonusAt(x: number, z: number): number {
  return Math.min(MAX_DISTANCE_BONUS, 1 + Math.hypot(x, z) / DISTANCE_PER_BONUS);
}

export function depositKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function depositInCell(
  planet: Planet,
  biome: Biome,
  cx: number,
  cz: number,
  generation: number,
  hasScanner: boolean,
): Deposit | null {
  const roll = (salt: number) => hash(biome.seed, cx, cz, salt + generation * 64);
  const guaranteed = cx === GUARANTEED_CELL.x && cz === GUARANTEED_CELL.z;
  if (!guaranteed && roll(1) > DEPOSIT_CHANCE) return null;

  const x = (cx + 0.2 + roll(2) * 0.6) * DEPOSIT_CELL;
  const z = (cz + 0.2 + roll(3) * 0.6) * DEPOSIT_CELL;
  if (Math.hypot(x, z) < SHIP_CLEARANCE) return null;

  const y = groundHeight(biome, x, z);
  if (biome.liquid && y < biome.liquid.level + 0.3) return null;

  const resourceId = pickResource(planet.resources, {
    hasScanner,
    rareBonus: rareBonusAt(x, z),
    roll: roll(4),
  });
  const maxCharges = ITEMS[resourceId].rarity === 'rare' ? 2 : 4;
  return {
    key: depositKey(cx, cz),
    x,
    y,
    z,
    rotation: roll(5) * Math.PI * 2,
    scale: 0.85 + roll(6) * 0.45,
    resourceId,
    charges: maxCharges,
    maxCharges,
  };
}
