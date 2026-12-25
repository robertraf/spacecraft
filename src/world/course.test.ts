import { describe, expect, it } from 'vitest';
import { PLANETS } from '../data/gameData';
import { BIOMES } from './biomes';
import { mapHeading, mapPoint, turnArrow } from './course';

describe('star map projection', () => {
  it('keeps every planet inside the map, with room for its label', () => {
    for (const planet of PLANETS) {
      const { left, top } = mapPoint(...BIOMES[planet.id].orbit.position);
      expect(left).toBeGreaterThan(0.08);
      expect(left).toBeLessThan(0.92);
      expect(top).toBeGreaterThan(0.08);
      expect(top).toBeLessThan(0.78);
    }
  });

  it('turns headings the way the map is drawn', () => {
    expect(mapHeading(0, -1)).toBeCloseTo(0);
    expect(mapHeading(1, 0)).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(mapHeading(0, 1))).toBeCloseTo(Math.PI);
  });
});

describe('turnArrow', () => {
  it('disappears once the ship points at the target', () => {
    expect(turnArrow(0, 0, -100)).toBeNull();
    expect(turnArrow(5, 5, -100)).toBeNull();
  });

  it('points to the side to turn to, also for targets behind', () => {
    expect(turnArrow(100, 0, -10)).toBeCloseTo(Math.PI / 2);
    expect(turnArrow(-100, 0, 80)).toBeCloseTo(-Math.PI / 2);
    expect(turnArrow(0, 100, 0)).toBeCloseTo(0);
  });
});
