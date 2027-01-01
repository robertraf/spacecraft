import { describe, expect, it } from 'vitest';
import { PLANETS } from '../data/gameData';
import { Battle, DODGE_X, squadronSize, type BattleEvent, type Controls } from './battle';

const IDLE: Controls = { moveX: 0, moveY: 0, yaw: 0, pitch: 0, fire: false, blink: false };
const STEP = 1 / 60;

/** Repeatable randomness, so a change of rules is the only reason to fail. */
function seeded(seed = 7): () => number {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function battleWith(equipment: string[] = [], planetId = 'terra-nova', touch = false) {
  return new Battle(planetId, equipment, { touch, random: seeded() });
}

function run(battle: Battle, seconds: number, controls: (battle: Battle) => Partial<Controls> = () => ({})) {
  const events: BattleEvent[] = [];
  for (let t = 0; t < seconds && !battle.isOver; t += STEP) {
    battle.update(STEP, { ...IDLE, ...controls(battle) });
    events.push(...battle.events);
  }
  return events;
}

/** Holds the trigger on the closest enemy, and steps aside when a shot gets near. */
function gunner(battle: Battle): Partial<Controls> {
  const threat = [...battle.shots, ...battle.enemies.filter(e => e.isDiving)].find(
    ({ position: { x, y, z } }) => z > -40 && Math.hypot(x - battle.position.x, y - battle.position.y) < 7,
  );
  const side = threat && threat.position.x > battle.position.x ? -1 : 1;
  const closest = [...battle.enemies].sort((a, b) => b.position.z - a.position.z).find(e => e.position.z < -10);
  if (!closest) return {};
  const offset = closest.position.clone().sub(battle.position);
  const turn = (wanted: number, now: number) => Math.max(-0.02, Math.min(0.02, wanted - now));
  return {
    moveX: threat ? side : -battle.position.x / DODGE_X,
    yaw: turn(Math.atan2(-offset.x, -offset.z), battle.yaw),
    pitch: turn(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)), battle.pitch),
    fire: true,
  };
}

describe('battle', () => {
  it('sends bigger squadrons up to a limit', () => {
    expect([1, 2, 7, 30].map(squadronSize)).toEqual([6, 8, 18, 18]);
    const battle = battleWith();
    expect(battle.enemies).toHaveLength(6);
    battle.startWave(3);
    expect(battle.enemies).toHaveLength(10);
  });

  it.each(PLANETS.map(p => p.id))('can be won on %s by aiming and shooting', planetId => {
    const battle = battleWith([], planetId);
    const events = run(battle, 90, gunner);
    expect(battle.stage).toBe('cleared');
    expect(battle.wavesCleared).toBe(1);
    expect(events.filter(e => e.type === 'kill')).toHaveLength(6);
    expect(battle.score).toBeGreaterThan(50);
  });

  it('is lost by sitting still, and then pays nothing for the first wave', () => {
    const battle = battleWith();
    const events = run(battle, 120);
    expect(battle.stage).toBe('lost');
    expect(battle.hull).toBe(0);
    expect(battle.wavesCleared).toBe(0);
    expect(events.filter(e => e.type === 'hurt')).toHaveLength(3);
  });

  it('keeps the waves already beaten when a later one is lost', () => {
    const battle = battleWith();
    battle.startWave(4);
    run(battle, 120);
    expect(battle.stage).toBe('lost');
    expect(battle.wavesCleared).toBe(3);
  });

  it('carries hull and score over to the next wave', () => {
    const battle = battleWith();
    battle.hull = 2;
    battle.score = 80;
    battle.startWave(2);
    expect([battle.hull, battle.score, battle.stage]).toEqual([2, 80, 'fighting']);
  });

  it('does not change while paused', () => {
    const battle = battleWith();
    run(battle, 5);
    const before = battle.enemies.map(e => e.position.toArray());
    battle.update(0, { ...IDLE, moveX: 1, fire: true });
    expect(battle.enemies.map(e => e.position.toArray())).toEqual(before);
    expect(battle.bolts).toHaveLength(0);
  });

  it('keeps the ship and the aim within bounds', () => {
    const battle = battleWith();
    run(battle, 3, () => ({ moveX: 1, yaw: 1, pitch: -1 }));
    expect(battle.position.x).toBe(DODGE_X);
    expect(Math.abs(battle.yaw)).toBeLessThan(1);
    expect(Math.abs(battle.pitch)).toBeLessThan(1);
  });

  describe('equipment', () => {
    /** A lone enemy straight ahead, and another right behind it. */
    function shootAt(equipment: string[]) {
      const battle = battleWith(equipment);
      battle.enemies.length = 2;
      battle.enemies.forEach((enemy, i) => {
        enemy.hp = enemy.maxHp = 100;
        enemy.slot.set(0, 0, -i * 15);
        enemy.position.set(0, 7, -115 - i * 15);
      });
      for (let t = 0; t < 1; t += STEP) {
        battle.update(STEP, { ...IDLE, ...gunner(battle), moveX: 0 });
      }
      return { battle, damage: battle.enemies.map(e => 100 - e.hp) };
    }

    it('fires from both wings with the space pickaxe', () => {
      expect(shootAt(['space-pickaxe']).damage[0]).toBe(shootAt([]).damage[0] * 2);
    });

    it('hits three times as hard with the quantum drill', () => {
      expect(shootAt(['quantum-drill']).damage[0]).toBe(shootAt([]).damage[0] * 3);
    });

    it('goes through enemies with the electric pickaxe', () => {
      expect(shootAt([]).damage[1]).toBe(0);
      expect(shootAt(['electric-pickaxe']).damage[1]).toBeGreaterThan(0);
    });

    it('adds a hull point with the shield generator', () => {
      expect(battleWith(['shield-gen']).hull).toBe(battleWith().hull + 1);
    });

    it('dodges faster with the jetpack', () => {
      const [slow, fast] = [battleWith(), battleWith(['jetpack'])];
      for (const battle of [slow, fast]) run(battle, 0.5, () => ({ moveX: 1 }));
      expect(fast.position.x).toBeGreaterThan(slow.position.x * 1.3);
    });

    it('blinks out of danger with the warp drive, and only when charged', () => {
      const battle = battleWith(['warp-drive']);
      battle.update(STEP, { ...IDLE, blink: true });
      const { x } = battle.position;
      expect(Math.abs(x)).toBeGreaterThan(10);
      expect(battle.invulnerable).toBeGreaterThan(0);
      expect(battle.blinkCharge).toBe(0);
      battle.update(STEP, { ...IDLE, blink: true });
      expect(battle.position.x).toBe(x);

      const without = battleWith();
      without.update(STEP, { ...IDLE, blink: true });
      expect(without.position.x).toBe(0);
      expect(without.blinkCharge).toBeNull();
    });
  });

  it('heals enemies that regenerate, up to full health', () => {
    const battle = battleWith([], 'verdantis');
    const enemy = battle.enemies.find(e => e.type.regenerates)!;
    enemy.hp = 1;
    run(battle, 9);
    expect(enemy.hp).toBe(enemy.maxHp);
  });

  it('can be dodged: a shot misses a ship that moved away', () => {
    const battle = battleWith();
    battle.enemies.forEach(enemy => enemy.position.setZ(-10_000));
    battle.shots.push({
      position: battle.position.clone().setZ(-90),
      velocity: battle.velocity.clone().set(0, 0, 48),
      life: 12,
      struck: new Set(),
    });
    for (let t = 0; t < 2.2; t += STEP) battle.update(STEP, { ...IDLE, moveX: 1 });
    expect(battle.hull).toBe(battle.maxHull);
    expect(battle.shots).toHaveLength(0);
  });
});
