/**
 * @fileoverview Draws a {@link Battle}: enemies, shots and explosions.
 *
 * Everything is instanced and allocated up front, so a crowded fight costs
 * about ten draw calls and nothing compiles in the middle of it.
 *
 * @module BattleView
 */

import * as THREE from 'three';
import type { Battle, Projectile } from '../battle';
import { enemyLooks, type EnemyLook } from './enemies';

const MAX_ENEMIES = 20;
const MAX_BOLTS = 40;
const MAX_SHOTS = 60;
const MAX_BLASTS = 24;
const MAX_DEBRIS = 220;
const DEBRIS_PER_KILL = 18;
const ENEMY_SCALE = 1.25;

const BOLT_COLOR = '#5ff2dc';
const SHOT_COLOR = '#ff4a30';

const FORWARD = new THREE.Vector3(0, 0, 1);

interface Blast {
  position: THREE.Vector3;
  color: THREE.Color;
  size: number;
  duration: number;
  age: number;
}

interface Debris {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  size: number;
  life: number;
}

export class BattleView {
  /** Place it where the battle happens. Its -Z is the way the ship faces. */
  readonly object = new THREE.Group();

  private readonly looks: EnemyLook[];
  private readonly hulls: THREE.InstancedMesh[];
  private readonly glows: THREE.InstancedMesh[];
  private readonly bolts = glowing(new THREE.BoxGeometry(0.22, 0.22, 9), MAX_BOLTS);
  private readonly shots = glowing(new THREE.IcosahedronGeometry(0.8, 2), MAX_SHOTS);
  /** Soft lights that face the player: a halo per enemy shot, then the explosions. */
  private readonly halo = haloTexture();
  private readonly halos = glowing(new THREE.PlaneGeometry(2, 2), MAX_SHOTS + MAX_BLASTS, this.halo);
  private readonly debrisMesh: THREE.InstancedMesh;

  private readonly blasts: Blast[] = [];
  private readonly debris: Debris[] = [];
  private nextDebris = 0;
  private time = 0;

  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly scale = new THREE.Vector3();
  private readonly vector = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor(planetId: string) {
    this.looks = enemyLooks(planetId);
    const hullMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.55,
      metalness: 0.25,
      // Keeps the side away from the sun readable against black.
      emissive: '#39415a',
      emissiveIntensity: 0.5,
    });
    const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.hulls = this.looks.map(look => new THREE.InstancedMesh(look.hull, hullMaterial, MAX_ENEMIES));
    this.glows = this.looks.map(look => new THREE.InstancedMesh(look.glow, glowMaterial, MAX_ENEMIES));
    this.debrisMesh = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(1),
      new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true, emissive: '#2a2a30' }),
      MAX_DEBRIS,
    );
    for (const mesh of this.meshes()) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      // The shader depends on this, so it has to be there from the start.
      mesh.setColorAt(0, this.color.set('white'));
      this.object.add(mesh);
    }
    this.fill(this.bolts, BOLT_COLOR, 2.2);
    this.fill(this.shots, SHOT_COLOR, 2);
  }

  /** `facing` is the way the camera looks, in the frame of the battle. */
  update(dt: number, battle: Battle, facing: THREE.Quaternion): void {
    this.time += dt;
    for (const event of battle.events) {
      if (event.type === 'kill') this.explode(event.at, this.looks[event.kind].color);
      if (event.type === 'hit') this.blast(event.at, BOLT_COLOR, 5, 0.18);
      if (event.type === 'enemy-fire') this.blast(event.at, SHOT_COLOR, 7, 0.25);
    }
    this.drawEnemies(battle);
    this.drawBolts(battle.bolts);
    this.drawShots(battle.shots);
    this.drawHalos(dt, battle.shots, facing);
    this.drawDebris(dt);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.halo.dispose();
    for (const mesh of this.meshes()) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  private meshes(): THREE.InstancedMesh[] {
    return [...this.hulls, ...this.glows, this.bolts, this.shots, this.halos, this.debrisMesh];
  }

  private fill(mesh: THREE.InstancedMesh, color: string, strength: number): void {
    this.color.set(color).multiplyScalar(strength);
    for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setColorAt(i, this.color);
  }

  private explode(at: THREE.Vector3, color: string): void {
    this.blast(at, '#fff3d6', 16, 0.3);
    this.blast(at, color, 27, 0.7);
    for (let i = 0; i < DEBRIS_PER_KILL; i++) {
      const velocity = new THREE.Vector3().randomDirection().multiplyScalar(12 + Math.random() * 34);
      this.debris[this.nextDebris] = {
        position: at.clone(),
        velocity,
        spin: new THREE.Vector3().randomDirection().multiplyScalar(8),
        size: 0.3 + Math.random() * 0.9,
        life: 0.9 + Math.random() * 0.8,
      };
      this.debrisMesh.setColorAt(this.nextDebris, this.color.set(Math.random() < 0.35 ? color : '#77706c'));
      this.nextDebris = (this.nextDebris + 1) % MAX_DEBRIS;
    }
    this.debrisMesh.instanceColor!.needsUpdate = true;
  }

  private blast(at: THREE.Vector3, color: string, size: number, duration: number): void {
    if (this.blasts.length === MAX_BLASTS) this.blasts.shift();
    this.blasts.push({ position: at.clone(), color: new THREE.Color(color), size, duration, age: 0 });
  }

  private drawEnemies(battle: Battle): void {
    const counts = this.hulls.map(() => 0);
    for (const enemy of battle.enemies) {
      const { position, velocity, kind, flash, isDiving } = enemy;
      const index = counts[kind]++;
      // They lean into their turns, and divers spin on the way in.
      this.euler.set(
        THREE.MathUtils.clamp(velocity.y * 0.02, -0.5, 0.5) + 0.12,
        THREE.MathUtils.clamp(velocity.x * 0.02, -0.7, 0.7),
        THREE.MathUtils.clamp(-velocity.x * 0.03, -0.8, 0.8) +
          (isDiving ? this.time * 5 : Math.sin(this.time * 1.3 + enemy.id) * 0.18),
      );
      this.rotation.setFromEuler(this.euler);
      this.scale.setScalar(ENEMY_SCALE * (1 + flash * 0.12));
      this.matrix.compose(position, this.rotation, this.scale);
      this.hulls[kind].setMatrixAt(index, this.matrix);
      this.glows[kind].setMatrixAt(index, this.matrix);
      this.hulls[kind].setColorAt(index, this.color.setScalar(1 + flash * 5));
      // The lights dim with damage, so a weak enemy can be told apart.
      const power = 0.5 + 1.5 * (enemy.hp / enemy.maxHp);
      this.glows[kind].setColorAt(index, this.color.setScalar(power + flash * 2));
    }
    counts.forEach((count, kind) => {
      for (const mesh of [this.hulls[kind], this.glows[kind]]) {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
      }
    });
  }

  private drawBolts(bolts: Projectile[]): void {
    this.scale.setScalar(1);
    this.bolts.count = Math.min(bolts.length, MAX_BOLTS);
    for (let i = 0; i < this.bolts.count; i++) {
      this.rotation.setFromUnitVectors(FORWARD, this.vector.copy(bolts[i].velocity).normalize());
      this.bolts.setMatrixAt(i, this.matrix.compose(bolts[i].position, this.rotation, this.scale));
    }
    this.bolts.instanceMatrix.needsUpdate = true;
  }

  private drawShots(shots: Projectile[]): void {
    this.shots.count = Math.min(shots.length, MAX_SHOTS);
    const pulse = 1 + Math.sin(this.time * 22) * 0.15;
    for (let i = 0; i < this.shots.count; i++) {
      this.rotation.setFromUnitVectors(FORWARD, this.vector.copy(shots[i].velocity).normalize());
      const size = pulse * Math.min(1, Math.abs(shots[i].position.z) * 0.06);
      this.scale.set(size, size, 2.4 * size);
      this.shots.setMatrixAt(i, this.matrix.compose(shots[i].position, this.rotation, this.scale));
    }
    this.shots.instanceMatrix.needsUpdate = true;
  }

  private drawHalos(dt: number, shots: Projectile[], facing: THREE.Quaternion): void {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      this.blasts[i].age += dt;
      if (this.blasts[i].age >= this.blasts[i].duration) this.blasts.splice(i, 1);
    }
    const lit = this.shots.count;
    this.halos.count = lit + this.blasts.length;
    this.color.set(SHOT_COLOR);
    for (let i = 0; i < lit; i++) {
      // A near miss should whoosh past, not fill the view.
      this.scale.setScalar(Math.min(3.4, Math.abs(shots[i].position.z) * 0.15));
      this.halos.setMatrixAt(i, this.matrix.compose(shots[i].position, facing, this.scale));
      this.halos.setColorAt(i, this.color);
    }
    this.blasts.forEach(({ position, color, size, duration, age }, i) => {
      const progress = age / duration;
      this.scale.setScalar(size * (0.25 + 0.75 * (1 - (1 - progress) ** 3)));
      this.halos.setMatrixAt(lit + i, this.matrix.compose(position, facing, this.scale));
      this.halos.setColorAt(lit + i, this.color.copy(color).multiplyScalar(2.4 * (1 - progress) ** 1.5));
    });
    this.halos.instanceMatrix.needsUpdate = true;
    this.halos.instanceColor!.needsUpdate = true;
  }

  private drawDebris(dt: number): void {
    this.debrisMesh.count = this.debris.length;
    this.debris.forEach((piece, i) => {
      piece.life -= dt;
      piece.position.addScaledVector(piece.velocity, dt);
      this.euler.set(piece.spin.x * piece.life, piece.spin.y * piece.life, piece.spin.z * piece.life);
      this.scale.setScalar(piece.life > 0 ? piece.size * Math.min(1, piece.life * 2) : 0);
      this.matrix.compose(piece.position, this.rotation.setFromEuler(this.euler), this.scale);
      this.debrisMesh.setMatrixAt(i, this.matrix);
    });
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }
}

/** White in the middle, fading to nothing at the edge. */
function haloTexture(): THREE.DataTexture {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) + 0.5) / (size / 2) - 1;
    const y = (Math.floor(i / size) + 0.5) / (size / 2) - 1;
    const light = Math.max(0, 1 - Math.hypot(x, y)) ** 2.2 * 255;
    pixels.set([light, light, light, 255], i * 4);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function glowing(geometry: THREE.BufferGeometry, count: number, map: THREE.Texture | null = null): THREE.InstancedMesh {
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  return new THREE.InstancedMesh(geometry, material, count);
}
