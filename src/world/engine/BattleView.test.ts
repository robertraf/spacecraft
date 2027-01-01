import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PLANET_ENEMIES } from '../../data/battleData';
import { PLANETS } from '../../data/gameData';
import { Battle } from '../battle';
import { BattleView } from './BattleView';
import { enemyLooks } from './enemies';

const IDLE = { moveX: 0, moveY: 0, yaw: 0, pitch: 0, fire: false, blink: false };

describe('enemies', () => {
  it.each(PLANETS.map(p => p.id))('of %s have a shape each, about as big as their hit area', planetId => {
    const looks = enemyLooks(planetId);
    expect(looks).toHaveLength(PLANET_ENEMIES[planetId].length);
    for (const { hull, glow } of looks) {
      hull.computeBoundingSphere();
      expect(hull.boundingSphere!.radius).toBeGreaterThan(3);
      expect(hull.boundingSphere!.radius).toBeLessThan(7);
      expect(glow.attributes.position.count).toBeGreaterThan(0);
    }
  });
});

describe('battle view', () => {
  it('draws every enemy and shot of the largest wave', () => {
    const battle = new Battle('nebulon', [], { touch: false });
    const view = new BattleView('nebulon');
    const drawn = () => view.object.children.map(child => (child as THREE.InstancedMesh).count);
    battle.startWave(20);
    for (let i = 0; i < 60 * 8; i++) {
      battle.invulnerable = 1;
      battle.update(1 / 60, IDLE);
      view.update(1 / 60, battle, new THREE.Quaternion());
    }
    const [lightHull, heavyHull, lightGlow, heavyGlow, , shots] = drawn();
    expect(battle.shots.length).toBeGreaterThan(0);
    expect(lightHull + heavyHull).toBe(battle.enemies.length);
    expect([lightGlow, heavyGlow]).toEqual([lightHull, heavyHull]);
    expect(shots).toBe(battle.shots.length);
    view.dispose();
  });
});
