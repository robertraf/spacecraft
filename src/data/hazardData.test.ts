import { describe, expect, it } from 'vitest';
import { PLANETS } from './gameData';
import { PLANET_HAZARDS, hazardChance, rollHazard } from './hazardData';

/** Returns the given values in order, then repeats the last one. */
function sequence(...values: number[]) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

describe('planet hazards', () => {
  it('defines a hazard for every planet', () => {
    for (const planet of PLANETS) {
      expect(PLANET_HAZARDS[planet.id]).toBeDefined();
    }
  });

  it('scales with danger and is halved by a shield generator', () => {
    expect(hazardChance(1, [])).toBeCloseTo(0.06);
    expect(hazardChance(4, [])).toBeCloseTo(0.24);
    expect(hazardChance(4, ['shield-gen'])).toBeCloseTo(0.12);
  });

  it('does nothing when the roll beats the hazard chance', () => {
    expect(rollHazard('volcanus', 3, [], { coal: 5 }, sequence(0.5))).toBeNull();
  });

  it('destroys one cargo unit per danger level', () => {
    const outcome = rollHazard('volcanus', 3, [], { coal: 5 }, sequence(0));
    expect(outcome?.hazard.id).toBe('eruption');
    expect(outcome?.lost).toEqual({ coal: 3 });
  });

  it('never destroys tools, equipment or artifacts', () => {
    const inventory = { scanner: 1, jetpack: 1, 'solar-crown': 1, diamond: 1 };
    const outcome = rollHazard('nebulon', 4, [], inventory, sequence(0));
    expect(outcome?.lost).toEqual({ diamond: 1 });
  });

  it('halves the cargo lost with Titan Armor', () => {
    const outcome = rollHazard('nebulon', 4, ['titan-armor'], { stone: 10 }, sequence(0));
    expect(outcome?.lost).toEqual({ stone: 2 });
  });

  it('still triggers with an empty hold, costing only the haul', () => {
    const outcome = rollHazard('terra-nova', 1, [], {}, sequence(0));
    expect(outcome).toEqual({ hazard: PLANET_HAZARDS['terra-nova'], lost: {} });
  });
});
