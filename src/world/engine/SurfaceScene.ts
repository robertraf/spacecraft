/**
 * @fileoverview A planet's surface: terrain, sky, weather, scenery, deposits
 * and the parked ship. The ground is endless and follows the player.
 *
 * @module SurfaceScene
 */

import * as THREE from 'three';
import { ITEMS, PLANETS, type Planet } from '../../data/gameData';
import { BIOMES, DEPOSIT_LOOKS, type Biome, type DepositModel } from '../biomes';
import { DEPOSIT_CELL, DEPOSIT_RESPAWN_MS, depositInCell, depositKey, type Deposit } from '../deposits';
import { hash } from '../noise';
import { TERRAIN_CELL, groundHeight, isFresh, latticeHeight, scrollGrid } from '../terrain';
import { bakedMesh, disposeTree, type Assets } from './assets';
import { Beam, Chips, Drift } from './effects';

const TERRAIN_SEGMENTS = 224;
const TERRAIN_SHIFT = TERRAIN_CELL * 20;
const TERRAIN_ROW = TERRAIN_SEGMENTS + 1;
/** One extra sample on every side gives border vertices correct normals. */
const HEIGHT_ROW = TERRAIN_ROW + 2;
const DEPOSIT_VIEW_CELLS = 6;
const SHADOW_RANGE = 48;

/** Ship footprint: a capsule along Z. */
const SHIP_HALF_LENGTH = 3.4;
const SHIP_RADIUS = 2.4;

interface PropLayer {
  letter: 'a' | 'b' | 'c';
  cell: number;
  viewCells: number;
  clearance: number;
  /** Collision radius at scale 1, or 0 to walk through. */
  collider: number;
  scale: [number, number];
}

const PROP_LAYERS: PropLayer[] = [
  { letter: 'a', cell: 42, viewCells: 5, clearance: 24, collider: 1.7, scale: [0.8, 1.7] },
  { letter: 'b', cell: 17, viewCells: 7, clearance: 13, collider: 1.1, scale: [0.6, 1.3] },
  { letter: 'c', cell: 4.5, viewCells: 9, clearance: 8, collider: 0, scale: [0.6, 1.4] },
];

interface Props {
  layer: PropLayer;
  chance: number;
  mesh: THREE.InstancedMesh;
  center: string;
  /** Scenery never moves, so its ground height is kept from when it was placed. */
  colliders: { x: number; y: number; z: number; radius: number }[];
}

export interface DepositView {
  deposit: Deposit;
  object: THREE.Group;
  isRare: boolean;
  shake: number;
}

export class SurfaceScene {
  readonly scene = new THREE.Scene();
  readonly biome: Biome;
  readonly chips = new Chips();
  readonly beam = new Beam();
  readonly deposits = new Map<string, DepositView>();
  readonly ship = new THREE.Group();

  private readonly sun: THREE.DirectionalLight;
  private readonly sunDirection: THREE.Vector3;
  private readonly sky = new THREE.Group();
  private readonly drift: Drift;
  private readonly terrain: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly heights = new Float32Array(HEIGHT_ROW ** 2);
  private terrainCenter: { x: number; z: number } | null = null;
  private readonly liquid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  private readonly props: Props[] = [];
  private readonly oreMaterials = new Map<string, THREE.MeshStandardMaterial>();
  /** Mined-out cells: how often they regrew, and when the next one is due. */
  private readonly depleted = new Map<string, { generation: number; readyAt: number }>();
  private environment: THREE.WebGLRenderTarget | null = null;
  private depositCenter = '';
  private depositsCheckedAt = 0;
  private shipCastShadow = true;

  private constructor(
    readonly planet: Planet,
    private readonly models: Map<DepositModel, THREE.Group>,
    ground: THREE.Texture | null,
    space: THREE.Texture | null,
    planetMaps: Map<string, THREE.Texture | null>,
  ) {
    this.biome = BIOMES[planet.id];
    const { biome } = this;
    this.sunDirection = new THREE.Vector3(...biome.sun.direction).normalize();

    this.scene.fog = new THREE.FogExp2(biome.sky.horizon, biome.fogDensity);
    this.scene.add(new THREE.HemisphereLight(biome.ambient.sky, biome.ambient.ground, biome.ambient.intensity));

    this.sun = new THREE.DirectionalLight(biome.sun.color, biome.sun.intensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.autoUpdate = false;
    this.redrawShadows();
    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = shadowCamera.bottom = -SHADOW_RANGE;
    shadowCamera.right = shadowCamera.top = SHADOW_RANGE;
    shadowCamera.far = 240;
    this.scene.add(this.sun, this.sun.target);

    this.buildSky(space, planetMaps);
    this.terrain = this.buildTerrain(ground);
    if (biome.liquid) this.liquid = this.buildLiquid(biome.liquid);
    this.drift = new Drift(biome.particles);
    this.scene.add(this.sky, this.drift.object, this.chips.object, this.beam.object, this.ship);
    this.ship.position.y = this.heightAt(0, 0);
  }

  static async create(planetId: string, assets: Assets): Promise<SurfaceScene> {
    const planet = PLANETS.find(p => p.id === planetId) ?? PLANETS[0];
    const depositModels = [...new Set(planet.resources.map(id => DEPOSIT_LOOKS[id].model))];
    const others = neighbours(planet);
    const [ground, space, ship, maps, deposits, props] = await Promise.all([
      assets.texture(`ground-${planet.id}`, { repeat: true }),
      assets.texture('space'),
      assets.model('ship'),
      Promise.all(others.map(async p => [p.id, await assets.texture(`sky-${p.id}`)] as const)),
      Promise.all(depositModels.map(async name => [name, (await assets.model(name)) ?? fallbackDeposit()] as const)),
      Promise.all(PROP_LAYERS.map(layer => assets.model(`prop-${planet.id}-${layer.letter}`))),
    ]);
    const surface = new SurfaceScene(planet, new Map(deposits), ground, space, new Map(maps));
    if (ship) {
      const parked = ship.clone();
      enableShadows(parked, true);
      surface.ship.add(parked);
    }
    PROP_LAYERS.forEach((layer, i) => {
      const model = props[i];
      if (model) surface.addProps(layer, surface.biome.props[i], model);
    });
    return surface;
  }

  /** Fetches the files only this planet has, so that {@link create} finds them ready. */
  static async prefetch(planetId: string, assets: Assets): Promise<void> {
    const planet = PLANETS.find(p => p.id === planetId) ?? PLANETS[0];
    await Promise.all([
      assets.texture(`ground-${planet.id}`, { repeat: true }),
      ...neighbours(planet).map(p => assets.texture(`sky-${p.id}`)),
      ...planet.resources.map(id => assets.model(DEPOSIT_LOOKS[id].model)),
      ...PROP_LAYERS.map(layer => assets.model(`prop-${planet.id}-${layer.letter}`)),
    ]);
  }

  heightAt(x: number, z: number): number {
    return groundHeight(this.biome, x, z);
  }

  /**
   * Has the shadow map drawn again with the next picture. Otherwise the last
   * one is kept, so whatever changes a mesh with `castShadow` must call this.
   */
  redrawShadows(): void {
    this.sun.shadow.needsUpdate = true;
  }

  /** Moves the endless world to the player and advances everything that lives on it. */
  update(dt: number, time: number, player: THREE.Vector3, camera: THREE.Camera, pixelHeight: number, hasScanner: boolean): void {
    this.sky.position.copy(camera.position);
    this.drift.update(time, pixelHeight);
    this.chips.update(dt, this.biome.gravity, camera.position);
    if (this.liquid) {
      this.liquid.position.set(player.x, this.biome.liquid!.level, player.z);
      this.liquid.material.uniforms.uTime.value = time;
    }
    this.followTerrain(player);
    for (const props of this.props) this.followProps(props, player);
    this.followDeposits(player, hasScanner);
    for (const view of this.deposits.values()) {
      view.shake = Math.max(0, view.shake - dt * 3);
      const tilt = Math.sin(time * 70) * 0.03 * view.shake;
      if (tilt !== view.object.rotation.z) this.redrawShadows();
      view.object.rotation.z = tilt;
    }
    if (this.ship.visible !== this.shipCastShadow) this.redrawShadows();
    this.shipCastShadow = this.ship.visible;

    // Moving the shadow in whole steps keeps its edges from crawling, and most frames free of a redraw.
    const step = (SHADOW_RANGE * 2) / 2048 * 16;
    const center = this.sun.target.position;
    const [x, y, z] = [player.x, player.y, player.z].map(v => Math.round(v / step) * step);
    if (x !== center.x || y !== center.y || z !== center.z) this.redrawShadows();
    center.set(x, y, z);
    this.sun.position.copy(center).addScaledVector(this.sunDirection, 120);
  }

  /** Pushes a walking player out of the ship and large scenery. */
  collide(position: THREE.Vector3, feet: number): void {
    const push = (x: number, z: number, radius: number) => {
      const dx = position.x - x;
      const dz = position.z - z;
      const distance = Math.hypot(dx, dz);
      if (distance >= radius || distance < 1e-4) return;
      position.x = x + (dx / distance) * radius;
      position.z = z + (dz / distance) * radius;
    };
    if (feet < this.ship.position.y + 4) {
      push(0, Math.max(-SHIP_HALF_LENGTH, Math.min(SHIP_HALF_LENGTH, position.z)), SHIP_RADIUS + 0.4);
    }
    for (const { colliders } of this.props) {
      for (const c of colliders) {
        if (feet < c.y + c.radius * 2.2) push(c.x, c.z, c.radius + 0.4);
      }
    }
    for (const { deposit } of this.deposits.values()) {
      if (feet < deposit.y + 1.2) push(deposit.x, deposit.z, 0.75 * deposit.scale + 0.35);
    }
  }

  /** The deposit the player is looking at, within arm's reach. */
  aimedDeposit(origin: THREE.Vector3, direction: THREE.Vector3, reach: number): DepositView | null {
    let best: DepositView | null = null;
    let bestAlong = Infinity;
    const toDeposit = new THREE.Vector3();
    for (const view of this.deposits.values()) {
      const { deposit } = view;
      toDeposit.set(deposit.x, deposit.y + 0.6 * deposit.scale, deposit.z).sub(origin);
      const along = toDeposit.dot(direction);
      if (along < 0 || along > reach || along > bestAlong) continue;
      const miss = Math.sqrt(Math.max(0, toDeposit.lengthSq() - along * along));
      if (miss > 1.05 * deposit.scale) continue;
      best = view;
      bestAlong = along;
    }
    return best;
  }

  /** Uses up one charge. Returns true when the deposit shatters. */
  spendCharge(view: DepositView): boolean {
    const { deposit } = view;
    deposit.charges -= 1;
    if (deposit.charges > 0) {
      view.object.scale.setScalar(deposit.scale * (0.7 + (0.3 * deposit.charges) / deposit.maxCharges));
      this.redrawShadows();
      return false;
    }
    const generation = this.depleted.get(deposit.key)?.generation ?? 0;
    this.depleted.set(deposit.key, { generation: generation + 1, readyAt: performance.now() + DEPOSIT_RESPAWN_MS });
    this.removeDeposit(deposit.key);
    return true;
  }

  dispose(): void {
    for (const key of [...this.deposits.keys()]) this.removeDeposit(key);
    for (const { mesh } of this.props) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    for (const material of this.oreMaterials.values()) material.dispose();
    disposeTree(this.sky);
    this.terrain.geometry.dispose();
    this.terrain.material.dispose();
    this.liquid?.geometry.dispose();
    this.liquid?.material.dispose();
    this.drift.dispose();
    this.chips.dispose();
    this.beam.dispose();
    this.sun.shadow.dispose();
    this.environment?.dispose();
  }

  // -------------------------------------------------------------------------
  // Sky
  // -------------------------------------------------------------------------

  private buildSky(space: THREE.Texture | null, maps: Map<string, THREE.Texture | null>): void {
    const { sky, sun } = this.biome;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(700, 48, 32),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uTop: { value: new THREE.Color(sky.top) },
          uHorizon: { value: new THREE.Color(sky.horizon) },
          uSunColor: { value: new THREE.Color(sun.color) },
          uSun: { value: this.sunDirection },
          uSpace: { value: space },
          uStars: { value: space ? sky.stars : 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDirection;
          varying vec2 vUv;
          void main() {
            vDirection = position;
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uTop, uHorizon, uSunColor, uSun;
          uniform sampler2D uSpace;
          uniform float uStars;
          varying vec3 vDirection;
          varying vec2 vUv;
          void main() {
            vec3 d = normalize(vDirection);
            float up = max(d.y, 0.0);
            vec3 color = mix(uHorizon, uTop, 1.0 - pow(1.0 - up, 3.2));
            if (uStars > 0.0) color += texture2D(uSpace, vUv).rgb * uStars * 1.6 * smoothstep(0.02, 0.45, up);
            float s = max(dot(d, uSun), 0.0);
            color += uSunColor * (smoothstep(0.9988, 0.9995, s) * 7.0 + pow(s, 180.0) * 0.6 + pow(s, 9.0) * 0.16);
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    dome.renderOrder = -2;
    this.sky.add(dome);

    // Neighbouring planets hang in the sky as a hint of where to go next.
    const spots = [new THREE.Vector3(-0.5, 0.42, -0.75), new THREE.Vector3(0.85, 0.3, 0.35)];
    [...maps].forEach(([id, map], i) => {
      const disc = new THREE.Mesh(
        new THREE.SphereGeometry(i === 0 ? 62 : 26, 40, 28),
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uMap: { value: map },
            uHasMap: { value: map ? 1 : 0 },
            uColor: { value: new THREE.Color(PLANETS.find(p => p.id === id)!.color) },
            uSun: { value: this.sunDirection },
          },
          vertexShader: /* glsl */ `
            varying vec3 vNormalW;
            varying vec2 vUv;
            void main() {
              vNormalW = normalize(mat3(modelMatrix) * normal);
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
          fragmentShader: /* glsl */ `
            uniform sampler2D uMap;
            uniform float uHasMap;
            uniform vec3 uColor, uSun;
            varying vec3 vNormalW;
            varying vec2 vUv;
            void main() {
              vec3 surface = mix(uColor, texture2D(uMap, vUv).rgb * 1.6 + uColor * 0.25, uHasMap);
              float lit = smoothstep(-0.05, 0.7, dot(vNormalW, uSun));
              gl_FragColor = vec4(surface * lit * 0.75, 1.0);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
        }),
      );
      disc.position.copy(spots[i]).normalize().multiplyScalar(620);
      disc.renderOrder = -1;
      this.sky.add(disc);
    });
  }

  /** Lights reflective surfaces with this planet's own sky. */
  bakeEnvironment(renderer: THREE.WebGLRenderer): void {
    const generator = new THREE.PMREMGenerator(renderer);
    const skyOnly = new THREE.Scene();
    const parent = this.sky.parent;
    skyOnly.add(this.sky);
    this.sky.position.set(0, 0, 0);
    this.environment = generator.fromScene(skyOnly, 0.04, 1, 1000);
    parent?.add(this.sky);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.55;
    generator.dispose();
  }

  // -------------------------------------------------------------------------
  // Ground
  // -------------------------------------------------------------------------

  private buildTerrain(ground: THREE.Texture | null) {
    const count = TERRAIN_ROW ** 2;
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]] as const) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size));
    }
    const index: number[] = [];
    const row = TERRAIN_ROW;
    for (let z = 0; z < TERRAIN_SEGMENTS; z++) {
      for (let x = 0; x < TERRAIN_SEGMENTS; x++) {
        const i = z * row + x;
        index.push(i, i + row, i + 1, i + 1, i + row, i + row + 1);
      }
    }
    geometry.setIndex(index);

    const material = new THREE.MeshStandardMaterial({ map: ground, vertexColors: true, roughness: 0.94, metalness: 0 });
    material.defines = { ...material.defines, GROUND_GAIN: '1.7' };
    if (ground) {
      // A second, much larger sample of the same texture hides the tiling.
      material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec4 fine = texture2D(map, vMapUv);
          vec4 broad = texture2D(map, vMapUv.yx * 0.137 + 0.31);
          float far = smoothstep(12.0, 90.0, vViewPosition.z);
          diffuseColor *= mix(fine, broad, 0.35 + 0.4 * far) * vec4(vec3(GROUND_GAIN), 1.0);`,
        );
      };
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  private followTerrain(player: THREE.Vector3): void {
    const cx = Math.round(player.x / TERRAIN_SHIFT) * TERRAIN_SHIFT;
    const cz = Math.round(player.z / TERRAIN_SHIFT) * TERRAIN_SHIFT;
    const previous = this.terrainCenter;
    if (previous?.x === cx && previous.z === cz) return;
    this.terrainCenter = { x: cx, z: cz };

    const { biome, heights } = this;
    const row = TERRAIN_ROW;
    const wide = HEIGHT_ROW;
    // Most of the ground is still in view, so only the new strips are computed.
    const dx = previous ? (cx - previous.x) / TERRAIN_CELL : wide;
    const dz = previous ? (cz - previous.z) / TERRAIN_CELL : wide;
    scrollGrid(heights, wide, 1, dx, dz);
    const startX = cx - (TERRAIN_SEGMENTS / 2) * TERRAIN_CELL;
    const startZ = cz - (TERRAIN_SEGMENTS / 2) * TERRAIN_CELL;
    for (let z = 0; z < wide; z++) {
      for (let x = 0; x < wide; x++) {
        if (!isFresh(wide, x, z, dx, dz)) continue;
        heights[z * wide + x] = latticeHeight(biome, startX + (x - 1) * TERRAIN_CELL, startZ + (z - 1) * TERRAIN_CELL);
      }
    }

    const { position, normal, color, uv } = this.terrain.geometry.attributes as Record<string, THREE.BufferAttribute>;
    for (const attribute of [position, normal, color, uv]) {
      scrollGrid(attribute.array as Float32Array, row, attribute.itemSize, dx, dz);
    }
    const low = new THREE.Color(biome.tint.low);
    const high = new THREE.Color(biome.tint.high);
    const steep = new THREE.Color(biome.tint.steep);
    const mixed = new THREE.Color();
    const n = new THREE.Vector3();
    for (let z = 0; z < row; z++) {
      for (let x = 0; x < row; x++) {
        if (!isFresh(row, x, z, dx, dz)) continue;
        const i = z * row + x;
        const h = (z + 1) * wide + x + 1;
        const worldX = startX + x * TERRAIN_CELL;
        const worldZ = startZ + z * TERRAIN_CELL;
        n.set(heights[h - 1] - heights[h + 1], 2 * TERRAIN_CELL, heights[h - wide] - heights[h + wide]).normalize();
        position.setXYZ(i, worldX, heights[h], worldZ);
        normal.setXYZ(i, n.x, n.y, n.z);
        uv.setXY(i, worldX / 6, worldZ / 6);
        const altitude = THREE.MathUtils.smoothstep(heights[h], -biome.relief * 0.15, biome.relief * 0.35);
        mixed.copy(low).lerp(high, altitude).lerp(steep, THREE.MathUtils.smoothstep(1 - n.y, 0.06, 0.3));
        color.setXYZ(i, mixed.r, mixed.g, mixed.b);
      }
    }
    for (const attribute of [position, normal, color, uv]) attribute.needsUpdate = true;
  }

  private buildLiquid(liquid: NonNullable<Biome['liquid']>) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1100, 1100).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: liquid.opacity < 1,
        uniforms: {
          uTime: { value: 0 },
          uDeep: { value: new THREE.Color(liquid.deep) },
          uBright: { value: new THREE.Color(liquid.bright) },
          uFog: { value: new THREE.Color(this.biome.sky.horizon) },
          uFogDensity: { value: this.biome.fogDensity },
          uSun: { value: this.sunDirection },
          uSunColor: { value: new THREE.Color(this.biome.sun.color) },
          uOpacity: { value: liquid.opacity },
          uFlow: { value: liquid.contact === 'solid' ? 0 : liquid.contact === 'burn' ? 0.25 : 1 },
          uGlow: { value: liquid.contact === 'burn' ? 1.5 : 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uFogDensity, uOpacity, uFlow, uGlow;
          uniform vec3 uDeep, uBright, uFog, uSun, uSunColor;
          varying vec3 vWorld;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
          }
          float layers(vec2 p) { return noise(p) * 0.55 + noise(p * 2.3 + 7.0) * 0.3 + noise(p * 5.1) * 0.15; }
          void main() {
            float t = uTime * uFlow;
            vec2 p = vWorld.xz;
            float a = layers(p * 0.23 + vec2(t * 0.16, t * 0.09));
            float b = layers(p * 0.31 - vec2(t * 0.11, t * 0.14));
            float veins = pow(1.0 - abs(a + b - 1.0), uGlow > 0.0 ? 14.0 : 18.0);
            float d = distance(cameraPosition, vWorld);
            vec3 view = normalize(cameraPosition - vWorld);
            vec3 n = normalize(vec3((a - 0.5) * 0.35, 1.0, (b - 0.5) * 0.35));
            float fresnel = pow(1.0 - max(dot(view, n), 0.0), 4.0);
            vec3 color = mix(uDeep * mix(0.75, 1.15, a), uBright, veins * 0.4);
            color += uBright * veins * uGlow;
            if (uGlow == 0.0) {
              color = mix(color, uFog, fresnel * 0.75);
              color += uSunColor * pow(max(dot(reflect(-view, n), uSun), 0.0), 140.0) * 2.0;
            }
            float fog = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
            gl_FragColor = vec4(mix(color, uFog, fog), mix(uOpacity, 1.0, max(fresnel, fog)));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.scene.add(mesh);
    return mesh;
  }

  // -------------------------------------------------------------------------
  // Scenery
  // -------------------------------------------------------------------------

  private addProps(layer: PropLayer, chance: number, model: THREE.Group): void {
    const baked = bakedMesh(model);
    if (!baked) return;
    const mesh = new THREE.InstancedMesh(baked.geometry, baked.material, (layer.viewCells * 2 + 1) ** 2);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = layer.letter !== 'c';
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.props.push({ layer, chance, mesh, center: '', colliders: [] });
  }

  private followProps(props: Props, player: THREE.Vector3): void {
    const { layer, chance, mesh } = props;
    const cx = Math.floor(player.x / layer.cell);
    const cz = Math.floor(player.z / layer.cell);
    const center = `${cx},${cz}`;
    if (props.center === center) return;
    props.center = center;
    props.colliders = [];

    const { seed, liquid } = this.biome;
    const salt = layer.letter.charCodeAt(0) * 1000;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const scale = new THREE.Vector3();
    let count = 0;
    for (let x = cx - layer.viewCells; x <= cx + layer.viewCells; x++) {
      for (let z = cz - layer.viewCells; z <= cz + layer.viewCells; z++) {
        const roll = (n: number) => hash(seed, x, z, salt + n);
        if (roll(0) > chance) continue;
        position.set((x + roll(1)) * layer.cell, 0, (z + roll(2)) * layer.cell);
        if (Math.hypot(position.x, position.z) < layer.clearance) continue;
        position.y = this.heightAt(position.x, position.z);
        if (liquid && position.y < liquid.level + 0.1) continue;
        const size = THREE.MathUtils.lerp(layer.scale[0], layer.scale[1], roll(3));
        rotation.setFromAxisAngle(up, roll(4) * Math.PI * 2);
        mesh.setMatrixAt(count++, matrix.compose(position, rotation, scale.setScalar(size)));
        if (layer.collider) props.colliders.push({ x: position.x, y: position.y, z: position.z, radius: layer.collider * size });
      }
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.castShadow) this.redrawShadows();
  }

  // -------------------------------------------------------------------------
  // Deposits
  // -------------------------------------------------------------------------

  private followDeposits(player: THREE.Vector3, hasScanner: boolean): void {
    const cx = Math.floor(player.x / DEPOSIT_CELL);
    const cz = Math.floor(player.z / DEPOSIT_CELL);
    const center = `${cx},${cz}`;
    const now = performance.now();
    // Regrown deposits only need an occasional look.
    if (this.depositCenter === center && now - this.depositsCheckedAt < 2000) return;
    this.depositCenter = center;
    this.depositsCheckedAt = now;

    const wanted = new Set<string>();
    for (let x = cx - DEPOSIT_VIEW_CELLS; x <= cx + DEPOSIT_VIEW_CELLS; x++) {
      for (let z = cz - DEPOSIT_VIEW_CELLS; z <= cz + DEPOSIT_VIEW_CELLS; z++) {
        const key = depositKey(x, z);
        wanted.add(key);
        if (this.deposits.has(key)) continue;
        const regrowth = this.depleted.get(key);
        if (regrowth && now < regrowth.readyAt) continue;
        const deposit = depositInCell(this.planet, this.biome, x, z, regrowth?.generation ?? 0, hasScanner);
        if (deposit) this.addDeposit(deposit);
      }
    }
    for (const [key, view] of this.deposits) {
      // A half-mined deposit stays, so leaving and returning cannot refill it.
      if (!wanted.has(key) && view.deposit.charges === view.deposit.maxCharges) this.removeDeposit(key);
    }
  }

  private addDeposit(deposit: Deposit): void {
    const look = DEPOSIT_LOOKS[deposit.resourceId];
    const object = this.models.get(look.model)!.clone();
    enableShadows(object, true);
    object.traverse(child => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === 'Ore') {
        mesh.material = this.oreMaterial(deposit.resourceId, mesh.material as THREE.MeshStandardMaterial);
      }
    });
    object.position.set(deposit.x, deposit.y, deposit.z);
    object.rotation.y = deposit.rotation;
    object.scale.setScalar(deposit.scale);
    this.scene.add(object);
    this.redrawShadows();
    this.deposits.set(deposit.key, {
      deposit,
      object,
      isRare: ITEMS[deposit.resourceId].rarity === 'rare',
      shake: 0,
    });
  }

  private removeDeposit(key: string): void {
    // Geometry and materials are shared with every other deposit of its kind.
    this.deposits.get(key)?.object.removeFromParent();
    this.deposits.delete(key);
    this.redrawShadows();
  }

  private oreMaterial(resourceId: string, template: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    let material = this.oreMaterials.get(resourceId);
    if (!material) {
      const look = DEPOSIT_LOOKS[resourceId];
      material = template.clone();
      material.color.set(look.color);
      material.emissive.set(look.color);
      material.emissiveIntensity = look.glow;
      material.metalness = look.metalness;
      this.oreMaterials.set(resourceId, material);
    }
    return material;
  }
}

/** The planets that hang in this one's sky. */
function neighbours(planet: Planet): Planet[] {
  return PLANETS.filter(p => p.id !== planet.id).slice(0, 2);
}

function enableShadows(root: THREE.Object3D, receive: boolean): void {
  root.traverse(child => {
    child.castShadow = true;
    child.receiveShadow = receive;
  });
}

/** Keeps the game playable when a deposit model cannot be loaded. */
function fallbackDeposit(): THREE.Group {
  const group = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.75, 0),
    new THREE.MeshStandardMaterial({ name: 'Base', color: '#77716a', flatShading: true }),
  );
  const ore = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.6, 0),
    new THREE.MeshStandardMaterial({ name: 'Ore', flatShading: true }),
  );
  base.position.y = 0.3;
  ore.position.y = 0.85;
  return group.add(base, ore);
}
