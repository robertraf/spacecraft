/**
 * @fileoverview The star system between planets: sun, planets, asteroids and
 * the arcade flight model.
 *
 * @module SpaceScene
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PLANETS } from '../../data/gameData';
import { BIOMES } from '../biomes';
import { noise2 } from '../noise';
import { disposeTree, type Assets } from './assets';
import { Streaks, createAtmosphere } from './effects';

export const CRUISE_SPEED = 95;
export const BOOST_SPEED = 420;
export const THRUSTER_BONUS = 1.5;

const SUN_RADIUS = 260;
const ASTEROIDS = 420;

/** Landing opens this far above a planet's surface. */
const LANDING_ALTITUDE = 240;

/** The ship cannot dive below this. Landing takes over from here. */
const MIN_ALTITUDE = 110;

/** How close to the crosshair a planet must be to become the target. */
const TARGET_CONE = Math.cos(THREE.MathUtils.degToRad(14));

export interface Steering {
  yaw: number;
  pitch: number;
  roll: number;
  /** -1 (brake and reverse) to 1 (full ahead). */
  throttle: number;
  boost: boolean;
  topSpeedFactor: number;
}

interface PlanetBody {
  id: string;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  radius: number;
}

export class SpaceScene {
  readonly scene = new THREE.Scene();
  readonly planets: PlanetBody[] = [];
  readonly position = new THREE.Vector3();
  readonly orientation = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  /** Smoothed turn rates (rad/s), also used to lean the cockpit. */
  readonly turn = new THREE.Vector3();

  private readonly streaks = new Streaks();
  private readonly backdrop: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly sun: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly rocks: THREE.InstancedMesh;
  private readonly rockBodies: { position: THREE.Vector3; radius: number }[] = [];
  private environment: THREE.WebGLRenderTarget | null = null;
  private readonly forward = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();

  private constructor(space: THREE.Texture | null, maps: (THREE.Texture | null)[]) {
    this.backdrop = new THREE.Mesh(
      new THREE.SphereGeometry(9000, 48, 32),
      new THREE.MeshBasicMaterial({ map: space, color: space ? '#ffffff' : '#03040a', side: THREE.BackSide, depthWrite: false }),
    );
    this.backdrop.renderOrder = -1;

    this.sun = new THREE.Mesh(
      new THREE.SphereGeometry(SUN_RADIUS, 48, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9a0').multiplyScalar(1.9) }),
    );
    const sunlight = new THREE.PointLight('#fff1dc', 3.4, 0, 0);
    this.scene.add(this.backdrop, this.sun, sunlight, new THREE.AmbientLight('#8494c4', 0.22), this.streaks.object);

    PLANETS.forEach((planet, i) => {
      const { orbit } = BIOMES[planet.id];
      const position = new THREE.Vector3(...orbit.position);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(orbit.radius, 96, 64),
        new THREE.MeshStandardMaterial({
          map: maps[i],
          color: maps[i] ? '#ffffff' : planet.color,
          roughness: 0.9,
          // The abandoned station and the lava world glow on their night side.
          emissive: planet.id === 'nebulon' || planet.id === 'volcanus' ? '#ffffff' : '#000000',
          emissiveMap: maps[i],
          emissiveIntensity: 0.25,
        }),
      );
      const atmosphere = createAtmosphere(orbit.radius, orbit.atmosphere, position.clone().negate());
      mesh.position.copy(position);
      atmosphere.position.copy(position);
      this.scene.add(mesh, atmosphere);
      this.planets.push({ id: planet.id, mesh, position, radius: orbit.radius });
    });

    this.rocks = this.buildAsteroids();
    this.scene.add(this.rocks);
  }

  /** Every file the scene needs. Also called ahead of time, to have them ready. */
  static load(assets: Assets): Promise<(THREE.Texture | null)[]> {
    return Promise.all([assets.texture('space'), ...PLANETS.map(p => assets.texture(`planet-${p.id}`))]);
  }

  static async create(assets: Assets): Promise<SpaceScene> {
    const [space, ...maps] = await SpaceScene.load(assets);
    return new SpaceScene(space, maps);
  }

  bakeEnvironment(renderer: THREE.WebGLRenderer): void {
    const generator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.environment = generator.fromScene(room, 0.04);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.22;
    disposeTree(room);
    generator.dispose();
  }

  /** Puts the ship in orbit, with the planet behind it and its course, or the nearest planet, ahead. */
  leavePlanet(planetId: string, course: string | null = null): void {
    const origin = this.body(planetId);
    const destination = course === planetId ? undefined : this.planets.find(p => p.id === course);
    const next = destination ?? this.planets
      .filter(p => p !== origin)
      .sort((a, b) => a.position.distanceTo(origin.position) - b.position.distanceTo(origin.position))[0];
    this.placeFacing(origin, next.position);
    this.velocity.copy(this.forward).multiplyScalar(CRUISE_SPEED * 0.6);
  }

  /** Where the ship stands to defend a planet: the planet to one side, the sun on the other. */
  battlePost(planetId: string): { position: THREE.Vector3; orientation: THREE.Quaternion } {
    const { position: center, radius } = this.body(planetId);
    const up = new THREE.Vector3(0, 1, 0);
    const sunward = center.clone().negate().setY(0).normalize();
    const side = new THREE.Vector3().crossVectors(sunward, up);
    const at = (sideways: number, towardsSun: number, height: number) =>
      center.clone()
        .addScaledVector(side, sideways * radius)
        .addScaledVector(sunward, towardsSun * radius)
        .addScaledVector(up, height * radius);
    const position = at(2.6, 2.2, 0.5);
    const matrix = new THREE.Matrix4().lookAt(position, at(0, 1.3, 0.5), up);
    return { position, orientation: new THREE.Quaternion().setFromRotationMatrix(matrix) };
  }

  /** Keeps the scene going around a camera that is not the flying ship. */
  watchFrom(position: THREE.Vector3, velocity: THREE.Vector3, dt: number): void {
    this.backdrop.position.copy(position);
    this.streaks.update(velocity);
    for (const planet of this.planets) planet.mesh.rotation.y += dt * 0.006;
  }

  /** Asteroids stay out of battles, where they would hide enemies. */
  showAsteroids(visible: boolean): void {
    this.rocks.visible = visible;
  }

  /** Drops out of warp in front of a planet. */
  warpTo(planetId: string): void {
    const body = this.body(planetId);
    this.scratch.copy(this.position).sub(body.position).normalize();
    this.position.copy(body.position).addScaledVector(this.scratch, body.radius * 2.4);
    this.face(body.position);
    this.velocity.copy(this.forward).multiplyScalar(CRUISE_SPEED * 0.4);
  }

  /** Advances the flight. Returns the impact speed when the ship hits something. */
  update(dt: number, steering: Steering): number {
    this.turn.x = THREE.MathUtils.damp(this.turn.x, steering.pitch, 7, dt);
    this.turn.y = THREE.MathUtils.damp(this.turn.y, steering.yaw, 7, dt);
    this.turn.z = THREE.MathUtils.damp(this.turn.z, steering.roll, 5, dt);
    const spin = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.turn.x * dt, this.turn.y * dt, this.turn.z * dt),
    );
    this.orientation.multiply(spin).normalize();
    this.forward.set(0, 0, -1).applyQuaternion(this.orientation);

    const top = (steering.boost && steering.throttle >= 0 ? BOOST_SPEED : CRUISE_SPEED) * steering.topSpeedFactor;
    const throttle = steering.boost && steering.throttle >= 0 ? 1 : Math.max(-0.35, steering.throttle);
    this.scratch.copy(this.forward).multiplyScalar(top * throttle);
    this.velocity.lerp(this.scratch, 1 - Math.exp(-dt * (throttle === 0 ? 0.7 : 1.5)));
    this.position.addScaledVector(this.velocity, dt);

    let impact = this.bounce(this.sun.position, SUN_RADIUS + 60);
    for (const planet of this.planets) impact = Math.max(impact, this.bounce(planet.position, planet.radius + MIN_ALTITUDE));
    for (const rock of this.rockBodies) impact = Math.max(impact, this.bounce(rock.position, rock.radius + 4));

    this.backdrop.position.copy(this.position);
    this.streaks.update(this.velocity);
    for (const planet of this.planets) planet.mesh.rotation.y += dt * 0.006;
    return impact;
  }

  /** The planet near the crosshair, and whether the ship is close enough to land. */
  navigation(): { planetId: string; distance: number; canLand: boolean } | null {
    let best: { planetId: string; distance: number; canLand: boolean } | null = null;
    let bestScore = -Infinity;
    for (const planet of this.planets) {
      this.scratch.copy(planet.position).sub(this.position);
      const range = this.scratch.length();
      const distance = Math.max(0, range - planet.radius);
      const canLand = distance < LANDING_ALTITUDE;
      const alignment = this.scratch.dot(this.forward) / range;
      // A nearby planet fills the view, so its edge counts as aiming at it.
      const cone = Math.min(TARGET_CONE, Math.cos(Math.asin(Math.min(1, planet.radius / range))));
      if (!canLand && alignment < cone) continue;
      const score = canLand ? 2 : alignment;
      if (score > bestScore) {
        bestScore = score;
        best = { planetId: planet.id, distance, canLand };
      }
    }
    return best;
  }

  /** Nose direction in world space. */
  get heading(): THREE.Vector3 {
    return this.forward;
  }

  dispose(): void {
    this.streaks.dispose();
    this.rocks.dispose();
    this.environment?.dispose();
    disposeTree(this.scene);
  }

  private body(planetId: string): PlanetBody {
    return this.planets.find(p => p.id === planetId) ?? this.planets[0];
  }

  private placeFacing(origin: PlanetBody, target: THREE.Vector3): void {
    this.scratch.copy(target).sub(origin.position).normalize();
    this.position.copy(origin.position).addScaledVector(this.scratch, origin.radius + LANDING_ALTITUDE * 1.4);
    this.position.y += origin.radius * 0.25;
    this.face(target);
  }

  private face(target: THREE.Vector3): void {
    const matrix = new THREE.Matrix4().lookAt(this.position, target, new THREE.Vector3(0, 1, 0));
    this.orientation.setFromRotationMatrix(matrix);
    this.forward.set(0, 0, -1).applyQuaternion(this.orientation);
    this.turn.set(0, 0, 0);
  }

  private bounce(center: THREE.Vector3, radius: number): number {
    this.scratch.copy(this.position).sub(center);
    const distance = this.scratch.length();
    if (distance >= radius) return 0;
    const normal = this.scratch.divideScalar(distance || 1);
    this.position.copy(center).addScaledVector(normal, radius);
    const inward = -this.velocity.dot(normal);
    if (inward <= 0) return 0;
    this.velocity.addScaledVector(normal, inward * 1.4);
    return inward;
  }

  private buildAsteroids(): THREE.InstancedMesh {
    const geometry = new THREE.IcosahedronGeometry(1, 3);
    const vertex = new THREE.Vector3();
    const points = geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      vertex.fromBufferAttribute(points, i);
      const bump = noise2(5, vertex.x * 1.7 + 9, vertex.y * 1.7 + vertex.z * 2.3) * 0.45;
      const dent = noise2(9, vertex.x * 4 + vertex.z * 3, vertex.y * 4) * 0.12;
      vertex.multiplyScalar(1 + bump + dent);
      points.setXYZ(i, vertex.x, vertex.y * 0.8, vertex.z);
    }
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ color: '#8a7f76', roughness: 1, flatShading: true });
    const mesh = new THREE.InstancedMesh(geometry, material, ASTEROIDS);
    mesh.frustumCulled = false;
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    for (let i = 0; i < ASTEROIDS; i++) {
      const angle = Math.random() * Math.PI * 2;
      const orbit = 2050 + (Math.random() - 0.5) * 520;
      const position = new THREE.Vector3(
        Math.cos(angle) * orbit,
        (Math.random() - 0.5) * 260,
        Math.sin(angle) * orbit,
      );
      const radius = 4 + Math.random() ** 3 * 34;
      rotation.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
      mesh.setMatrixAt(i, matrix.compose(position, rotation, new THREE.Vector3().setScalar(radius)));
      this.rockBodies.push({ position, radius });
    }
    return mesh;
  }
}
