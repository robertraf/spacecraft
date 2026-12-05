/**
 * @fileoverview Planet hazards: the risk side of mining on dangerous planets.
 *
 * Every mining attempt can trigger the current planet's hazard. The chance
 * grows with the planet's danger level. A triggered hazard ruins the haul and
 * destroys cargo. Shield generators make hazards rarer and Titan Armor halves
 * the cargo lost.
 *
 * @module hazardData
 */

import { ITEMS, isEquippableItem } from './gameData';

/** Hazard chance added per danger level (danger 4 → 24%). */
export const HAZARD_CHANCE_PER_DANGER = 0.06;

/** Multiplier applied to the hazard chance with a shield generator. */
export const SHIELD_HAZARD_MULTIPLIER = 0.5;

export interface Hazard {
  id: string;
  emoji: string;
}

/** Hazard flavor per planet. Translated under `hazards.<id>`. */
export const PLANET_HAZARDS: Record<string, Hazard> = {
  'terra-nova': { id: 'quake', emoji: '🫨' },
  volcanus: { id: 'eruption', emoji: '🌋' },
  glacius: { id: 'blizzard', emoji: '🌨️' },
  verdantis: { id: 'spores', emoji: '🍄' },
  nebulon: { id: 'void-rift', emoji: '🕳️' },
};

export function hazardChance(dangerLevel: number, equipment: string[]): number {
  const base = dangerLevel * HAZARD_CHANCE_PER_DANGER;
  return equipment.includes('shield-gen') ? base * SHIELD_HAZARD_MULTIPLIER : base;
}

/** Units of cargo a hazard destroys. Titan Armor halves it (rounded down). */
export function hazardDamage(dangerLevel: number, equipment: string[]): number {
  return equipment.includes('titan-armor') ? Math.floor(dangerLevel / 2) : dangerLevel;
}

export interface HazardOutcome {
  hazard: Hazard;
  lost: Record<string, number>;
}

/**
 * Rolls the planet hazard for one mining attempt.
 *
 * Returns null when nothing happens. Otherwise returns which cargo units were
 * destroyed, picked one unit at a time from resources and materials (never
 * tools, equipment, or artifacts).
 */
export function rollHazard(
  planetId: string,
  dangerLevel: number,
  equipment: string[],
  inventory: Record<string, number>,
  random: () => number = Math.random,
): HazardOutcome | null {
  const hazard = PLANET_HAZARDS[planetId];
  if (!hazard) return null;
  if (random() >= hazardChance(dangerLevel, equipment)) return null;

  const cargo = { ...inventory };
  const lost: Record<string, number> = {};
  for (let i = 0; i < hazardDamage(dangerLevel, equipment); i++) {
    const candidates = Object.keys(cargo).filter(id => ITEMS[id] && !isEquippableItem(id) && cargo[id] > 0);
    if (candidates.length === 0) break;
    const itemId = candidates[Math.floor(random() * candidates.length)];
    cargo[itemId] -= 1;
    lost[itemId] = (lost[itemId] ?? 0) + 1;
  }
  return { hazard, lost };
}
