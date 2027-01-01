/**
 * @fileoverview Rules of the cockpit battle: waves, enemies, shots and damage.
 *
 * Everything happens in a frame where the ship faces -Z and holds its post
 * near the origin. It dodges sideways and up, and aims freely within a cone.
 * Nothing here draws or plays sound: each update lists what happened in
 * {@link Battle.events} for the engine to show.
 *
 * @module battle
 */

import { Vector3 } from 'three';
import {
  BASE_LIVES,
  PLANET_ENEMIES,
  WAVE_CLEAR_BONUS,
  getEquipmentBonuses,
  type BattleBonuses,
  type EnemyType,
} from '../data/battleData';

/** How far the ship can dodge from its post. */
export const DODGE_X = 17;
export const DODGE_Y = 9;
const DODGE_SPEED = 21;

export const AIM_YAW = 0.62;
export const AIM_PITCH = 0.42;

const MAX_SQUADRON = 18;
const SPAWN_Z = -330;
const ENEMY_RADIUS = 6;
/** Shots only come from enemies this close, so that they can be seen coming. */
const FIRING_RANGE = 170;

const BOLT_SPEED = 260;
const BOLT_LIFE_S = 1.1;
const FIRE_INTERVAL_S = 0.2;
const WING = 2.6;

const SHOT_SPEED = 48;
const SHIP_RADIUS = 2.5;
const RAM_RADIUS = 6.5;
const INVULNERABLE_S = 1.4;
const BLINK_INVULNERABLE_S = 0.8;
const REGENERATE_S = 1.6;

/** Extra angle around an enemy that still counts as aiming at it. */
const AIM_HELP = 0.02;
const AIM_HELP_TOUCH = 0.05;

/** Lets the last explosion play before the result shows. */
const OUTCOME_DELAY_S = 1.3;

export interface Controls {
  /** -1 to 1. */
  moveX: number;
  moveY: number;
  /** Turn since the last update, in radians. */
  yaw: number;
  pitch: number;
  fire: boolean;
  blink: boolean;
}

export interface Enemy {
  id: number;
  /** Position in the planet's list of enemy types. */
  kind: number;
  type: EnemyType;
  hp: number;
  maxHp: number;
  position: Vector3;
  velocity: Vector3;
  /** Place in the formation, from its centre. */
  slot: Vector3;
  isDiving: boolean;
  /** 1 right after a hit, fading to 0. */
  flash: number;
  sinceHit: number;
}

export interface Projectile {
  position: Vector3;
  velocity: Vector3;
  life: number;
  /** Enemies a piercing bolt already went through. */
  struck: Set<number>;
}

export type BattleEvent =
  | { type: 'fire' | 'blink' | 'hurt' | 'lost' | 'cleared' }
  | { type: 'enemy-fire' | 'dive' | 'hit'; at: Vector3 }
  | { type: 'kill'; at: Vector3; kind: number };

export type BattleStage = 'fighting' | 'cleared' | 'lost';

export function squadronSize(wave: number): number {
  return Math.min(4 + wave * 2, MAX_SQUADRON);
}

/** Enemy shots per second, for the whole squadron. */
function fireRate(wave: number): number {
  return Math.min(0.65 + wave * 0.2, 2.6);
}

export class Battle {
  readonly bonuses: BattleBonuses;
  readonly types: EnemyType[];
  readonly enemies: Enemy[] = [];
  readonly bolts: Projectile[] = [];
  readonly shots: Projectile[] = [];
  /** What happened in the last update. */
  readonly events: BattleEvent[] = [];
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly maxHull: number;
  hull: number;
  yaw = 0;
  pitch = 0;
  wave = 0;
  score = 0;
  stage: BattleStage = 'fighting';
  /** Enemy under the crosshair. Bolts lead it on their own. */
  target: Enemy | null = null;
  invulnerable = 0;
  /** Seconds until the ship can blink again. */
  blinkWait = 0;

  private time = 0;
  private outcomeTime = 0;
  private fireWait = 0;
  private enemyFireWait = 0;
  private diveWait = 0;
  private wing = 1;
  private nextId = 0;
  private readonly aimHelp: number;
  private readonly scratch = new Vector3();

  constructor(
    planetId: string,
    equipment: string[],
    private readonly options: { touch: boolean; random?: () => number },
  ) {
    this.types = PLANET_ENEMIES[planetId] ?? PLANET_ENEMIES['terra-nova'];
    this.bonuses = getEquipmentBonuses(equipment);
    this.maxHull = BASE_LIVES + this.bonuses.extraLives;
    this.hull = this.maxHull;
    this.aimHelp = options.touch ? AIM_HELP_TOUCH : AIM_HELP;
    this.startWave(1);
  }

  /** Waves the player has beaten, which is what rewards depend on. */
  get wavesCleared(): number {
    return this.stage === 'cleared' ? this.wave : this.wave - 1;
  }

  /** The fight is decided and its last explosion has played. */
  get isOver(): boolean {
    return this.stage !== 'fighting' && this.outcomeTime >= OUTCOME_DELAY_S;
  }

  /** 0 right after a blink to 1 when ready, or null without a warp drive. */
  get blinkCharge(): number | null {
    const { teleportCooldown } = this.bonuses;
    return teleportCooldown ? 1 - this.blinkWait / teleportCooldown : null;
  }

  /** Direction the nose points in. */
  get aim(): Vector3 {
    const flat = Math.cos(this.pitch);
    return new Vector3(-Math.sin(this.yaw) * flat, Math.sin(this.pitch), -Math.cos(this.yaw) * flat);
  }

  startWave(wave: number): void {
    this.wave = wave;
    this.stage = 'fighting';
    this.outcomeTime = 0;
    this.time = 0;
    this.enemyFireWait = 2.5;
    this.diveWait = 6;
    this.fireWait = 0;
    this.invulnerable = 0;
    this.target = null;
    this.enemies.length = 0;
    this.bolts.length = 0;
    this.shots.length = 0;

    const size = squadronSize(wave);
    const columns = Math.min(3 + Math.floor(wave / 2), 6);
    const rows = Math.ceil(size / columns);
    for (let i = 0; i < size; i++) {
      const row = Math.floor(i / columns);
      const inRow = Math.min(columns, size - row * columns);
      const slot = new Vector3(
        ((i % columns) - (inRow - 1) / 2) * 17,
        (row - (rows - 1) / 2) * 13,
        -row * 9,
      );
      const kind = row % this.types.length;
      const type = this.types[kind];
      // Real aim misses more than the grid did, so enemies take a few hits.
      const hp = type.hp * 2 + 1;
      this.enemies.push({
        id: this.nextId++,
        kind,
        type,
        hp,
        maxHp: hp,
        position: new Vector3(slot.x * 2.5, slot.y * 2 + 20, SPAWN_Z - i * 14),
        velocity: new Vector3(),
        slot,
        isDiving: false,
        flash: 0,
        sinceHit: 0,
      });
    }
  }

  update(dt: number, controls: Controls): void {
    this.events.length = 0;
    if (dt <= 0) return;
    this.time += dt;
    this.moveShip(dt, controls);
    this.moveEnemies(dt);
    this.target = this.findTarget();
    if (this.stage === 'fighting') {
      this.fire(dt, controls.fire);
      this.enemyFire(dt);
      this.sendDiver(dt);
    } else {
      this.outcomeTime += dt;
    }
    this.moveBolts(dt);
    this.moveShots(dt);
    if (this.stage === 'fighting' && this.enemies.length === 0) {
      this.stage = 'cleared';
      this.score += WAVE_CLEAR_BONUS;
      this.shots.length = 0;
      this.events.push({ type: 'cleared' });
    }
  }

  private random(): number {
    return (this.options.random ?? Math.random)();
  }

  private moveShip(dt: number, controls: Controls): void {
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.blinkWait = Math.max(0, this.blinkWait - dt);
    if (this.stage === 'lost') return;
    this.yaw = clamp(this.yaw + controls.yaw, AIM_YAW);
    this.pitch = clamp(this.pitch + controls.pitch, AIM_PITCH);

    const speed = DODGE_SPEED * (this.bonuses.shipSpeed > 1 ? 1.5 : 1);
    const grip = 1 - Math.exp(-dt * 6);
    this.velocity.x += (controls.moveX * speed - this.velocity.x) * grip;
    this.velocity.y += (controls.moveY * speed - this.velocity.y) * grip;
    this.position.x = clamp(this.position.x + this.velocity.x * dt, DODGE_X);
    this.position.y = clamp(this.position.y + this.velocity.y * dt, DODGE_Y);
    if (Math.abs(this.position.x) === DODGE_X) this.velocity.x = 0;
    if (Math.abs(this.position.y) === DODGE_Y) this.velocity.y = 0;

    if (controls.blink && this.bonuses.teleportCooldown > 0 && this.blinkWait === 0) {
      // To the far side, where nothing is aimed.
      this.position.x = this.position.x > 0 ? -DODGE_X * 0.8 : DODGE_X * 0.8;
      this.velocity.set(0, 0, 0);
      this.blinkWait = this.bonuses.teleportCooldown;
      this.invulnerable = Math.max(this.invulnerable, BLINK_INVULNERABLE_S);
      this.events.push({ type: 'blink' });
    }
  }

  private moveEnemies(dt: number): void {
    const advance = Math.min(28, this.time * 0.8);
    const centerX = Math.sin(this.time * 0.45) * 14;
    const centerY = 7 + Math.sin(this.time * 0.7) * 3;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      const { position, velocity } = enemy;
      enemy.flash = Math.max(0, enemy.flash - dt * 6);
      enemy.sinceHit += dt;
      if (enemy.type.regenerates && enemy.hp < enemy.maxHp && enemy.sinceHit > REGENERATE_S) {
        enemy.hp++;
        enemy.sinceHit = 0;
      }

      if (enemy.isDiving) {
        // Up close it can no longer turn, which leaves room to get out of the way.
        if (position.z < -38) {
          const time = -position.z / velocity.z;
          const turn = 1 - Math.exp(-dt * 2.2);
          velocity.x += ((this.position.x - position.x) / time - velocity.x) * turn;
          velocity.y += ((this.position.y - position.y) / time - velocity.y) * turn;
        }
        position.addScaledVector(velocity, dt);
        if (position.distanceTo(this.position) < RAM_RADIUS && this.canBeHurt()) {
          this.events.push({ type: 'kill', at: position.clone(), kind: enemy.kind });
          this.enemies.splice(i, 1);
          this.hurt();
        } else if (position.z > 25) {
          enemy.isDiving = false;
          position.set(enemy.slot.x * 2.5, 45, SPAWN_Z);
          velocity.set(0, 0, 0);
        }
        continue;
      }

      const bob = Math.sin(this.time * 1.7 + enemy.id * 2.4);
      this.scratch.set(
        centerX + enemy.slot.x + bob * 1.5,
        centerY + enemy.slot.y + Math.cos(this.time * 1.3 + enemy.id) * 1.5,
        enemy.slot.z - 88 + advance,
      );
      const before = { x: position.x, y: position.y, z: position.z };
      position.lerp(this.scratch, 1 - Math.exp(-dt * 1.5));
      velocity.set(position.x - before.x, position.y - before.y, position.z - before.z).divideScalar(dt);
    }
  }

  private sendDiver(dt: number): void {
    this.diveWait -= dt;
    if (this.diveWait > 0) return;
    this.diveWait = Math.max(2, 6 - this.wave * 0.45);
    const ready = this.enemies.filter(enemy => !enemy.isDiving && -enemy.position.z < FIRING_RANGE);
    if (ready.length === 0) return;
    const diver = ready[Math.floor(this.random() * ready.length)];
    diver.isDiving = true;
    diver.velocity.set((this.random() - 0.5) * 50, 14, Math.min(70, 38 + this.wave * 3) / diver.type.speed);
    this.events.push({ type: 'dive', at: diver.position.clone() });
  }

  private enemyFire(dt: number): void {
    this.enemyFireWait -= dt;
    if (this.enemyFireWait > 0) return;
    const ready = this.enemies.filter(({ position: { z } }) => -z < FIRING_RANGE && -z > 40);
    if (ready.length === 0) return;
    const shooter = ready[Math.floor(this.random() * ready.length)];
    this.enemyFireWait = (0.6 + this.random() * 0.8) / (fireRate(this.wave) * shooter.type.fireRate);

    // Half of the shots go where the ship is heading, so neither staying nor drifting is safe.
    const time = shooter.position.distanceTo(this.position) / SHOT_SPEED;
    const lead = this.random() < 0.5 ? 0 : Math.min(time, 1);
    const goal = this.position.clone().addScaledVector(this.velocity, lead);
    goal.x = clamp(goal.x, DODGE_X) + (this.random() - 0.5) * 3;
    goal.y = clamp(goal.y, DODGE_Y) + (this.random() - 0.5) * 3;
    this.shots.push({
      position: shooter.position.clone(),
      velocity: goal.sub(shooter.position).setLength(SHOT_SPEED),
      life: 12,
      struck: new Set(),
    });
    this.events.push({ type: 'enemy-fire', at: shooter.position.clone() });
  }

  private findTarget(): Enemy | null {
    const aim = this.aim;
    let best: Enemy | null = null;
    let bestOffset = Infinity;
    for (const enemy of this.enemies) {
      this.scratch.subVectors(enemy.position, this.position);
      const distance = this.scratch.length();
      if (this.scratch.z > -8 || distance > BOLT_SPEED * BOLT_LIFE_S) continue;
      const offset = this.scratch.angleTo(aim) - Math.atan(ENEMY_RADIUS / distance);
      if (offset < this.aimHelp && offset < bestOffset) {
        best = enemy;
        bestOffset = offset;
      }
    }
    return best;
  }

  private fire(dt: number, wanted: boolean): void {
    this.fireWait = Math.max(0, this.fireWait - dt);
    if (!wanted || this.fireWait > 0) return;
    this.fireWait = FIRE_INTERVAL_S;
    const aim = this.aim;
    const goal = new Vector3();
    if (this.target) {
      const { position, velocity } = this.target;
      goal.copy(position).addScaledVector(velocity, position.distanceTo(this.position) / BOLT_SPEED);
    } else {
      goal.copy(this.position).addScaledVector(aim, 130);
    }
    const right = new Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const muzzles = this.bonuses.extraBullets > 0 ? [-1, 1] : [(this.wing = -this.wing)];
    for (const side of muzzles) {
      const position = this.position.clone().addScaledVector(right, side * WING).addScaledVector(aim, 4);
      position.y -= 1.1;
      this.bolts.push({
        position,
        velocity: goal.clone().sub(position).setLength(BOLT_SPEED),
        life: BOLT_LIFE_S,
        struck: new Set(),
      });
    }
    this.events.push({ type: 'fire' });
  }

  private moveBolts(dt: number): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const bolt = this.bolts[i];
      bolt.life -= dt;
      const hit = this.struckBy(bolt, dt);
      if (hit) this.damage(hit);
      if (hit && this.bonuses.piercing) bolt.struck.add(hit.id);
      if ((hit && !this.bonuses.piercing) || bolt.life <= 0) this.bolts.splice(i, 1);
      else bolt.position.addScaledVector(bolt.velocity, dt);
    }
  }

  private struckBy(bolt: Projectile, dt: number): Enemy | null {
    for (const enemy of this.enemies) {
      if (bolt.struck.has(enemy.id)) continue;
      if (passDistance(bolt, enemy.position, dt, this.scratch) < ENEMY_RADIUS) return enemy;
    }
    return null;
  }

  private damage(enemy: Enemy): void {
    enemy.hp -= this.bonuses.damageMultiplier;
    enemy.flash = 1;
    enemy.sinceHit = 0;
    const at = enemy.position.clone();
    if (enemy.hp > 0) {
      this.events.push({ type: 'hit', at });
      return;
    }
    this.score += enemy.type.score;
    this.enemies.splice(this.enemies.indexOf(enemy), 1);
    this.events.push({ type: 'kill', at, kind: enemy.kind });
  }

  private moveShots(dt: number): void {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const shot = this.shots[i];
      const isHit = this.canBeHurt() && passDistance(shot, this.position, dt, this.scratch) < SHIP_RADIUS;
      shot.position.addScaledVector(shot.velocity, dt);
      if (isHit || shot.position.z > 2) this.shots.splice(i, 1);
      if (isHit) this.hurt();
    }
  }

  private canBeHurt(): boolean {
    return this.stage === 'fighting' && this.invulnerable === 0;
  }

  private hurt(): void {
    this.hull--;
    this.invulnerable = INVULNERABLE_S;
    this.events.push({ type: 'hurt' });
    if (this.hull > 0) return;
    this.stage = 'lost';
    this.events.push({ type: 'lost' });
  }
}

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

/** How close a projectile comes to a point during a step, so fast ones cannot skip it. */
function passDistance({ position, velocity }: Projectile, point: Vector3, dt: number, scratch: Vector3): number {
  scratch.subVectors(point, position);
  const along = Math.max(0, Math.min(dt, scratch.dot(velocity) / velocity.lengthSq()));
  return scratch.addScaledVector(velocity, -along).length();
}
