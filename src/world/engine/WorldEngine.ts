/**
 * @fileoverview Runs the first-person game: the render loop, the player on
 * foot, the ship, and the trips between the two scenes.
 *
 * The engine owns nothing that must be saved. It asks the game to dig or to
 * arrive somewhere through its callbacks, and the game answers through
 * {@link WorldEngine.reportDig} and {@link WorldEngine.setLoadout}.
 *
 * @module WorldEngine
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { PLANETS, mineCooldown } from '../../data/gameData';
import { DEPOSIT_LOOKS } from '../biomes';
import { Battle } from '../battle';
import { turnArrow } from '../course';
import { Assets } from './assets';
import { AudioEngine } from './AudioEngine';
import { BattleView } from './BattleView';
import { Input } from './input';
import { Markers } from './markers';
import { ScenePass } from './ScenePass';
import { SpaceScene, THRUSTER_BONUS } from './SpaceScene';
import { SurfaceScene, type DepositView } from './SurfaceScene';

export type Phase = 'loading' | 'descent' | 'surface' | 'ascent' | 'space' | 'entry' | 'warp' | 'scramble' | 'battle';

export type DigResult =
  | { type: 'mined'; resourceId: string }
  | { type: 'empty' }
  | { type: 'full' }
  | { type: 'hazard'; hazardId: string };

export interface Hud {
  phase: Phase;
  planetId: string;
  prompt: 'board' | 'land' | null;
  deposit: { resourceId: string; charges: number; maxCharges: number } | null;
  /** Progress of the current dig, 0 to 1. */
  dig: number | null;
  /** On foot: way back to the ship, with its bearing relative to the view. */
  ship: { distance: number; angle: number } | null;
  /** Jetpack fuel 0 to 1, or null without a jetpack. */
  fuel: number | null;
  speed: number;
  navigation: { planetId: string; distance: number } | null;
  canWarp: boolean;
  /** In space: the way to the planet on course. No angle once the ship points at it. */
  course: { planetId: string; distance: number; angle: number | null } | null;
  /** In space: where the ship is and points to, for the star map. */
  flight: { x: number; y: number; z: number; forwardX: number; forwardZ: number } | null;
  battle: BattleHud | null;
}

export interface BattleHud {
  wave: number;
  score: number;
  enemies: number;
  hull: number;
  maxHull: number;
  hasTarget: boolean;
  /** Way to the nearest enemy when none is in view, in radians clockwise from up. */
  arrow: number | null;
  /** Charge of the emergency jump, 0 to 1, or null without a warp drive. */
  blink: number | null;
}

export interface BattleResult {
  /** `aborted`: the game had to leave, for instance because another save was loaded. */
  outcome: 'cleared' | 'lost' | 'aborted';
  wave: number;
  wavesCleared: number;
  score: number;
}

export interface Loadout {
  equipment: string[];
  isMining: boolean;
  isCargoFull: boolean;
}

export interface WorldEngineOptions {
  container: HTMLElement;
  planetId: string;
  touch: boolean;
  planetLabel: (planetId: string) => string;
  itemLabel: (itemId: string) => string;
  shipLabel: () => string;
  diverLabel: () => string;
  onHud: (hud: Hud) => void;
  onDig: (resourceId: string) => void;
  onCargoFull: () => void;
  onLand: (planetId: string) => void;
  onLockChange: (locked: boolean) => void;
  onBattleHit: (who: 'enemy' | 'player') => void;
  /** A wave ended. The battle waits for {@link WorldEngine.nextWave} or {@link WorldEngine.endBattle}. */
  onBattleResult: (result: BattleResult) => void;
}

const EYE_HEIGHT = 1.7;
const COCKPIT_HEIGHT = 2.6;
const WALK_SPEED = 5.2;
const RUN_SPEED = 9.5;
const JUMP_SPEED = 5;
const REACH = 5.2;
const BOARD_RANGE = 6.5;
const SCANNER_RANGE = 90;
const LOOK_SPEED = 0.0021;
const JETPACK_LIFT = 19;
const JETPACK_BURN_S = 3.2;
const JETPACK_REFILL_S = 2.4;
const SURFACE_FOV = 72;
const SPACE_FOV = 74;

const DESCENT_S = 6;
const DESCENT_HEIGHT = 150;
const ASCENT_S = 4.6;
const ASCENT_HEIGHT = 420;
const ENTRY_S = 2.2;
const WARP_S = 2.4;
const SCRAMBLE_S = 0.5;
const HUD_INTERVAL_S = 0.1;

/** Time between pictures while a panel covers the view. */
const COVERED_INTERVAL_S = 0.1;

/** A planet aimed at for this long is a likely destination, not one the view swept past. */
const TARGET_HOLD_S = 2;

interface BattleSession {
  battle: Battle;
  view: BattleView;
  /** The result of this wave was already reported. */
  isReported: boolean;
}

type ToolName = 'tool-basic' | 'tool-pickaxe' | 'tool-electric' | 'tool-quantum';

interface Tool {
  name: ToolName;
  model: THREE.Group;
  bit: THREE.Object3D | null;
  muzzle: THREE.Object3D | null;
}

/** The strongest tool equipped is the one in hand, as in the mining rules. */
function toolFor(equipment: string[]): ToolName {
  if (equipment.includes('quantum-drill')) return 'tool-quantum';
  if (equipment.includes('electric-pickaxe')) return 'tool-electric';
  if (equipment.includes('space-pickaxe')) return 'tool-pickaxe';
  return 'tool-basic';
}

export class WorldEngine {
  readonly audio = new AudioEngine();
  readonly input: Input;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly scenePass: ScenePass;
  private readonly bloom: UnrealBloomPass;
  private readonly camera = new THREE.PerspectiveCamera(SURFACE_FOV, 1, 0.05, 1000);
  private readonly assets = new Assets();
  private readonly markers: Markers;
  private readonly fader = document.createElement('div');
  private readonly resizeObserver: ResizeObserver;

  private surface: SurfaceScene | null = null;
  private space: SpaceScene | null = null;
  private planetId: string;
  private phase: Phase = 'loading';
  private phaseTime = 0;
  /** Bumped by every planet load, so that only the latest one is shown. */
  private loadToken = 0;
  private loadingNext = false;
  private started = false;
  private disposed = false;

  // Player on foot. `position` is at the feet.
  private readonly position = new THREE.Vector3(6, 0, 1.5);
  private readonly velocity = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private onGround = true;
  private stride = 0;
  private fuel = 1;
  private jetpackOn = false;

  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private shake = 0;
  private loadout: Loadout = { equipment: [], isMining: false, isCargoFull: false };
  private dig: { view: DepositView; startedAt: number; duration: number; nextHit: number } | null = null;
  private aimed: DepositView | null = null;
  private deniedAt = 0;
  private warpTarget: string | null = null;
  private course: string | null = null;
  private navigation: ReturnType<SpaceScene['navigation']> = null;
  /** How long the ship has pointed at the same planet. */
  private targetTime = 0;

  private session: BattleSession | null = null;
  /** Where to go back to after a battle. */
  private battleFrom: 'surface' | 'space' = 'surface';

  private readonly cockpit = new THREE.Group();
  private stick: THREE.Object3D | null = null;
  private throttle: THREE.Object3D | null = null;
  private readonly hand = new THREE.Group();
  private tool: Tool | null = null;
  private toolName: ToolName | null = null;
  private lookSway = new THREE.Vector2();

  private lastFrame = 0;
  private time = 0;
  private hudClock = 0;
  private covered = false;
  private pictureClock = 0;
  private pixelRatio: number;
  private slowTime = 0;

  constructor(private readonly options: WorldEngineOptions) {
    this.planetId = options.planetId;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.domElement.className = 'world-canvas';
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.surface?.redrawShadows());
    this.pixelRatio = Math.min(window.devicePixelRatio, options.touch ? 1.5 : 2);

    this.fader.className = 'world-fader';
    this.markers = new Markers(options.container.ownerDocument);
    options.container.append(this.renderer.domElement, this.markers.element, this.fader);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.composer = new EffectComposer(this.renderer, target);
    // Dense screens hide jagged edges by themselves, and have four times the pixels to pay for.
    this.scenePass = new ScenePass(this.camera, this.pixelRatio >= 2 ? 2 : 4);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.38, 0.5, 1);
    this.bloom.enabled = !options.touch;
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.camera.rotation.order = 'YXZ';
    this.camera.add(this.cockpit, this.hand);
    this.input = new Input(this.renderer.domElement, options.onLockChange);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(options.container);
    document.addEventListener('visibilitychange', this.onVisibility);

    void this.assets.model('cockpit').then(model => {
      if (!model || this.disposed) return;
      this.cockpit.add(model);
      this.stick = model.getObjectByName('Stick') ?? null;
      this.throttle = model.getObjectByName('Throttle') ?? null;
    });
    void this.loadSurface(options.planetId);
    this.renderer.setAnimationLoop(this.frame);
  }

  // -------------------------------------------------------------------------
  // Called by the UI
  // -------------------------------------------------------------------------

  /** Begins the landing. Must run inside a user gesture. */
  start(): void {
    this.audio.start();
    if (this.started) return;
    this.started = true;
    if (this.surface) this.enter('descent');
  }

  /** Follows planet changes that did not come from flying, like a loaded save. */
  syncPlanet(planetId: string): void {
    if (planetId === this.planetId) return;
    this.planetId = planetId;
    void this.loadSurface(planetId);
  }

  /** Behind a panel the world keeps going, but is drawn less often to save power. */
  setCovered(covered: boolean): void {
    this.covered = covered;
  }

  setLoadout(loadout: Loadout): void {
    this.loadout = loadout;
    const name = toolFor(loadout.equipment);
    if (name === this.toolName) return;
    this.toolName = name;
    void this.assets.model(name).then(template => {
      if (!template || this.disposed || this.toolName !== name) return;
      const model = template.clone();
      this.hand.clear();
      this.hand.add(model);
      this.tool = {
        name,
        model,
        bit: model.getObjectByName('Bit') ?? null,
        muzzle: model.getObjectByName('Muzzle') ?? null,
      };
    });
  }

  /** Planet to guide the player to, or null to stop. */
  setCourse(planetId: string | null): void {
    this.course = planetId;
    void this.prefetch();
  }

  /** Jumps to a planet picked on the map. */
  warpTo(planetId: string): void {
    if (this.phase !== 'space' || !this.loadout.equipment.includes('warp-drive')) return;
    this.warpTarget = planetId;
    this.prefetchPlanet(planetId);
    this.enter('warp');
  }

  /** Battles start on foot or in free flight, not in the middle of a trip. */
  startBattle(): boolean {
    if (this.phase !== 'surface' && this.phase !== 'space') return false;
    this.battleFrom = this.phase;
    this.dig = null;
    this.enter('scramble');
    return true;
  }

  nextWave(): void {
    if (!this.session) return;
    this.session.battle.startWave(this.session.battle.wave + 1);
    this.session.isReported = false;
  }

  /** Puts the player back where the battle found them. */
  endBattle(): void {
    if (this.phase !== 'battle' && this.phase !== 'scramble') return;
    this.dropBattle();
    if (this.battleFrom === 'space') {
      this.enter('space');
      return;
    }
    const { yaw, pitch, fuel } = this;
    const position = this.position.clone();
    this.showSurface(this.surface!);
    this.enter('surface');
    this.position.copy(position);
    Object.assign(this, { yaw, pitch, fuel });
  }

  /** Shows what came out of the dig the engine asked for. */
  reportDig(result: DigResult): void {
    const view = this.dig?.view ?? null;
    this.dig = null;
    switch (result.type) {
      case 'mined': {
        if (!view || !this.surface) return;
        const { deposit } = view;
        const origin = new THREE.Vector3(deposit.x, deposit.y + 0.9 * deposit.scale, deposit.z);
        const color = new THREE.Color(DEPOSIT_LOOKS[deposit.resourceId].color);
        this.surface.chips.burst(origin, color, 7, 3, true);
        this.audio.play(view.isRare ? 'pickup-rare' : 'pickup', { volume: 0.8 });
        if (this.surface.spendCharge(view)) {
          this.surface.chips.burst(origin, color, 34, 5);
          this.audio.play('ore-break');
          this.shake = Math.max(this.shake, 0.25);
        }
        return;
      }
      case 'empty':
        this.audio.play('empty', { volume: 0.7 });
        return;
      case 'full':
        this.audio.play('denied');
        return;
      case 'hazard':
        this.audio.play(`hazard-${result.hazardId}`);
        this.shake = 1.4;
        if (this.surface && this.onGround) {
          this.velocity.y = 3.2;
          this.onGround = false;
        }
        return;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.input.dispose();
    this.audio.dispose();
    this.dropBattle();
    this.surface?.dispose();
    this.space?.dispose();
    this.assets.dispose();
    this.scenePass.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.markers.element.remove();
    this.fader.remove();
  }

  // -------------------------------------------------------------------------
  // Phases
  // -------------------------------------------------------------------------

  private async loadSurface(planetId: string): Promise<void> {
    const token = ++this.loadToken;
    const surface = await SurfaceScene.create(planetId, this.assets);
    if (this.disposed || token !== this.loadToken) {
      surface.dispose();
      return;
    }
    surface.bakeEnvironment(this.renderer);
    if (this.phase === 'battle' || this.phase === 'scramble') {
      this.dropBattle();
      this.options.onBattleResult({ outcome: 'aborted', wave: 0, wavesCleared: 0, score: 0 });
    }
    this.surface?.dispose();
    this.surface = surface;
    this.planetId = planetId;
    this.dig = null;
    this.aimed = null;
    this.showSurface(surface);
    this.enter(this.started ? 'descent' : 'loading');
  }

  private showSurface(surface: SurfaceScene): void {
    this.audio.setBed('ambience', `ambience-${this.planetId}`);
    this.audio.setBed('music', 'music-surface');
    this.show(surface.scene, 1000, 0.05);
  }

  private async loadSpace(): Promise<void> {
    const space = await this.openSpace();
    if (!space) return;
    space.leavePlanet(this.planetId, this.course);
    this.showSpace(space);
    this.enter('space');
  }

  /** The space scene, built the first time. Null when the engine closed meanwhile. */
  private async openSpace(): Promise<SpaceScene | null> {
    if (!this.space) {
      const space = await SpaceScene.create(this.assets);
      if (this.disposed) {
        space.dispose();
        return null;
      }
      space.bakeEnvironment(this.renderer);
      this.space = space;
    }
    return this.space;
  }

  private showSpace(space: SpaceScene): void {
    this.audio.setBed('ambience', 'ambience-space');
    this.audio.setBed('music', 'music-space');
    this.show(space.scene, 20_000, 0.2);
  }

  private async loadBattle(): Promise<void> {
    const space = await this.openSpace();
    // The player may have given up, or another planet may have loaded.
    if (!space || this.phase !== 'scramble' || this.session) return;
    const view = new BattleView(this.planetId);
    const post = space.battlePost(this.planetId);
    view.object.position.copy(post.position);
    view.object.quaternion.copy(post.orientation);
    view.object.updateMatrixWorld();
    space.scene.add(view.object);
    space.showAsteroids(false);
    const battle = new Battle(this.planetId, this.loadout.equipment, { touch: this.options.touch });
    this.session = { battle, view, isReported: false };
    this.showSpace(space);
    this.enter('battle');
  }

  private dropBattle(): void {
    this.session?.view.dispose();
    this.session = null;
    this.space?.showAsteroids(true);
  }

  /** Fetches in the background what the trip ahead needs, once the current scene has everything. */
  private async prefetch(): Promise<void> {
    if (this.phase === 'surface' && !savesData()) {
      await this.audio.settled();
      if (this.disposed || this.phase !== 'surface') return;
      await SpaceScene.load(this.assets);
    }
    if (this.course && (this.phase === 'surface' || this.phase === 'space')) this.prefetchPlanet(this.course);
  }

  private prefetchPlanet(planetId: string): void {
    if (!this.disposed && !savesData()) void SurfaceScene.prefetch(planetId, this.assets);
  }

  private show(scene: THREE.Scene, far: number, near: number): void {
    scene.add(this.camera);
    this.scenePass.scene = scene;
    this.camera.far = far;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  private enter(phase: Phase): void {
    this.phase = phase;
    this.phaseTime = 0;
    this.loadingNext = false;
    this.input.takeActions();
    this.hudClock = 0;
    if (phase === 'descent') {
      this.yaw = 0;
      this.pitch = 0;
      this.audio.play('entry', { volume: 0.6 });
    }
    if (phase === 'ascent') {
      this.audio.play('hatch');
      this.audio.play('takeoff');
      this.dig = null;
      this.yaw = 0;
      this.pitch = 0;
      // The trip is certain now, so its files can load during the climb.
      void SpaceScene.load(this.assets);
    }
    if (phase === 'surface') {
      this.audio.play('hatch');
      this.position.set(6, this.surface!.heightAt(6, 1.5), 1.5);
      this.velocity.set(0, 0, 0);
      this.yaw = 0.25;
      this.pitch = 0;
      this.fuel = 1;
    }
    if (phase === 'entry') {
      this.audio.play('entry');
      void SurfaceScene.prefetch(this.planetId, this.assets);
    }
    if (phase === 'warp') this.audio.play('warp');
    if (phase === 'scramble') {
      this.audio.play('hatch');
      void SpaceScene.load(this.assets);
    }
    void this.prefetch();
  }

  private readonly frame = (now: number) => {
    const elapsed = this.lastFrame ? (now - this.lastFrame) / 1000 : 0;
    this.lastFrame = now;
    const dt = Math.min(elapsed, 0.05);
    this.time += dt;
    this.phaseTime += dt;
    this.shake = Math.max(0, this.shake - dt * 1.3);
    this.adaptQuality(elapsed);

    let fade = 0;
    let flash = false;
    let hurt = false;
    this.markers.begin();
    switch (this.phase) {
      case 'loading':
        fade = this.surface ? 0 : 1;
        this.orbitLandingSite();
        break;
      case 'descent':
        fade = 1 - this.phaseTime / 0.9;
        this.updateDescent();
        break;
      case 'surface':
        fade = 1 - this.phaseTime / 0.6;
        this.updateSurface(dt);
        break;
      case 'ascent':
        fade = (this.phaseTime - ASCENT_S + 0.9) / 0.9;
        this.updateAscent();
        break;
      case 'space':
        fade = 1 - this.phaseTime / 0.8;
        this.updateSpace(dt);
        break;
      case 'entry':
        fade = (this.phaseTime - ENTRY_S + 1.2) / 1.2;
        flash = true;
        this.updateEntry(dt);
        break;
      case 'warp':
        fade = 1 - Math.abs(this.phaseTime - WARP_S) / 0.35;
        flash = true;
        this.updateWarp(dt);
        break;
      case 'scramble':
        fade = this.phaseTime / SCRAMBLE_S;
        if (fade >= 1 && !this.loadingNext) {
          this.loadingNext = true;
          void this.loadBattle();
        }
        break;
      case 'battle': {
        this.updateBattle(dt);
        const pain = (this.session!.battle.invulnerable - 1) * 1.1;
        hurt = this.phaseTime > 0.8 && pain > 0;
        fade = hurt ? pain : 1 - this.phaseTime / 0.8;
        break;
      }
    }
    this.fader.style.opacity = String(THREE.MathUtils.clamp(fade, 0, 1));
    this.fader.classList.toggle('flash', flash);
    this.fader.classList.toggle('hurt', hurt);

    const onFoot = this.phase === 'surface';
    this.hand.visible = onFoot;
    const isScrambling = this.phase === 'scramble' && this.battleFrom === 'surface';
    this.cockpit.visible = !onFoot && this.phase !== 'loading' && !isScrambling;
    if (this.surface) this.surface.ship.visible = onFoot || this.phase === 'loading';
    this.updateSurfaceWorld(dt);
    this.updateLoops();
    this.markers.end();

    this.pictureClock -= elapsed;
    if (!this.covered || this.pictureClock <= 0) {
      this.pictureClock = COVERED_INTERVAL_S;
      this.composer.render(dt);
    }

    this.hudClock -= dt;
    if (this.hudClock <= 0) {
      this.hudClock = HUD_INTERVAL_S;
      this.options.onHud(this.hud());
    }
  };

  /** Slow turn around the ship behind the title screen. */
  private orbitLandingSite(): void {
    if (!this.surface) return;
    const angle = 0.9 + this.time * 0.04;
    const x = Math.sin(angle) * 13;
    const z = Math.cos(angle) * 13;
    this.position.set(x, 0, z);
    this.camera.position.set(x, this.surface.heightAt(x, z) + 2.1, z);
    // Wide screens keep the ship to the right of the title.
    const aside = this.camera.aspect > 1.2 ? 4.5 : 0;
    this.camera.lookAt(-Math.cos(angle) * aside, this.surface.ship.position.y + 2.6, Math.sin(angle) * aside);
    this.setFov(58);
  }

  private updateDescent(): void {
    const progress = Math.min(1, this.phaseTime / DESCENT_S);
    const remaining = (1 - progress) ** 2.6;
    const base = this.surface!.ship.position.y + COCKPIT_HEIGHT;
    this.position.set(0, 0, remaining * 70);
    this.camera.position.set(0, base + remaining * DESCENT_HEIGHT, remaining * 70);
    this.steadyCockpit(-0.55 * remaining, 0.05 + remaining * 0.45);
    if (progress === 1 && !this.loadingNext) {
      this.loadingNext = true;
      this.audio.play('touchdown');
      this.shake = 0.5;
    }
    if (this.phaseTime > DESCENT_S + 1.1) this.enter('surface');
  }

  private updateAscent(): void {
    const progress = Math.min(1, this.phaseTime / ASCENT_S);
    const climb = progress ** 2.6;
    const base = this.surface!.ship.position.y + COCKPIT_HEIGHT;
    this.position.set(0, 0, -climb * 160);
    this.camera.position.set(0, base + climb * ASCENT_HEIGHT, -climb * 160);
    this.steadyCockpit(Math.min(0.75, progress * 1.1), 0.25 + 0.4 * progress);
    if (progress === 1 && !this.loadingNext) {
      this.loadingNext = true;
      void this.loadSpace();
    }
  }

  /** Points the cockpit straight ahead with a pitch and a rumble (0 to 1). */
  private steadyCockpit(pitch: number, rumble: number): void {
    this.input.takeLook();
    this.input.takeActions();
    const jolt = rumble * 0.012 + this.shake * 0.02;
    this.camera.rotation.set(pitch + this.jitter(1) * jolt, this.jitter(2) * jolt, this.jitter(3) * jolt);
    this.setFov(SPACE_FOV);
  }

  private updateEntry(dt: number): void {
    const progress = Math.min(1, this.phaseTime / ENTRY_S);
    this.shake = Math.max(this.shake, progress * 0.8);
    this.space!.update(dt, { yaw: 0, pitch: 0, roll: 0, throttle: 0.5, boost: false, topSpeedFactor: 1 });
    this.placeInSpace(SPACE_FOV + progress * 18);
    if (progress === 1 && !this.loadingNext) {
      this.loadingNext = true;
      void this.loadSurface(this.planetId);
      this.options.onLand(this.planetId);
    }
  }

  private updateWarp(dt: number): void {
    const jumped = this.phaseTime >= WARP_S;
    if (jumped && this.warpTarget) {
      this.space!.warpTo(this.warpTarget);
      this.warpTarget = null;
    }
    const charge = jumped ? 0 : (this.phaseTime / WARP_S) ** 2;
    this.shake = Math.max(this.shake, charge * 0.6);
    this.space!.update(dt, {
      yaw: 0,
      pitch: 0,
      roll: 0,
      throttle: jumped ? 0 : 1,
      boost: !jumped,
      topSpeedFactor: 1 + charge * 1.5,
    });
    this.placeInSpace(SPACE_FOV + charge * 55);
    if (this.phaseTime > WARP_S + 0.5) this.enter('space');
  }

  // -------------------------------------------------------------------------
  // Space
  // -------------------------------------------------------------------------

  private updateSpace(dt: number): void {
    const space = this.space!;
    const look = this.input.takeLook();
    const perSecond = LOOK_SPEED / Math.max(dt, 1 / 240);
    const limit = 1.5;
    const { equipment } = this.loadout;
    const impact = space.update(dt, {
      yaw: THREE.MathUtils.clamp(-look.x * perSecond * 0.8, -limit, limit),
      pitch: THREE.MathUtils.clamp(-look.y * perSecond * 0.8, -limit, limit),
      roll: -this.input.moveX * 1.1,
      throttle: this.input.moveY,
      boost: this.input.boosting,
      topSpeedFactor: equipment.includes('jetpack') ? THRUSTER_BONUS : 1,
    });
    if (impact > 30) {
      this.shake = Math.min(1.2, impact / 200);
      this.audio.play('land', { volume: Math.min(1, impact / 150) });
    }

    const previous = this.navigation;
    this.navigation = space.navigation();
    if (this.navigation && this.navigation.planetId !== previous?.planetId) {
      this.audio.play('target', { volume: 0.5 });
      this.targetTime = 0;
    }
    const held = this.targetTime;
    this.targetTime += dt;
    if (this.navigation && held < TARGET_HOLD_S && this.targetTime >= TARGET_HOLD_S) {
      this.prefetchPlanet(this.navigation.planetId);
    }

    for (const action of this.input.takeActions()) {
      if (action === 'interact' && this.navigation?.canLand) {
        this.planetId = this.navigation.planetId;
        this.enter('entry');
        return;
      }
      if (action === 'warp' && this.canWarp()) {
        this.warpTo(this.navigation!.planetId);
        return;
      }
    }

    this.placeInSpace(SPACE_FOV + Math.min(20, space.velocity.length() / 28));
    for (const planet of space.planets) {
      const distance = Math.max(0, planet.position.distanceTo(space.position) - planet.radius);
      this.markers.show(planet.id, {
        text: `${this.options.planetLabel(planet.id)} · ${formatDistance(distance)}`,
        at: planet.position,
        camera: this.camera,
        kind: [
          'planet',
          planet.id === this.navigation?.planetId ? 'targeted' : '',
          planet.id === this.course ? 'course' : '',
        ].join(' ').trim(),
        color: PLANETS.find(p => p.id === planet.id)!.color,
      });
    }
  }

  private canWarp(): boolean {
    return (
      this.phase === 'space' &&
      this.navigation !== null &&
      !this.navigation.canLand &&
      this.loadout.equipment.includes('warp-drive')
    );
  }

  private placeInSpace(fov: number): void {
    const { position, orientation, turn } = this.space!;
    this.camera.position.copy(position);
    this.camera.quaternion.copy(orientation);
    this.camera.rotateX(this.jitter(1) * this.shake * 0.02);
    this.camera.rotateY(this.jitter(2) * this.shake * 0.02);
    this.camera.updateMatrixWorld();
    this.cockpit.rotation.set(turn.x * -0.018, turn.y * -0.025, turn.z * -0.03);
    this.stick?.rotation.set(turn.x * -0.18, 0, turn.y * 0.18 + turn.z * 0.1);
    this.throttle?.rotation.set(this.input.moveY * -0.3, 0, 0);
    this.setFov(fov);
  }

  // -------------------------------------------------------------------------
  // Battle
  // -------------------------------------------------------------------------

  private updateBattle(dt: number): void {
    const session = this.session!;
    const { battle, view } = session;
    const look = this.input.takeLook();
    const wantsBlink = this.input.takeActions().includes('warp');
    // A battle waits while the player is in a menu.
    const step = this.input.isActive ? dt : 0;
    battle.update(step, {
      moveX: this.input.moveX,
      moveY: this.input.moveY,
      yaw: -look.x * LOOK_SPEED,
      pitch: -look.y * LOOK_SPEED,
      fire: this.input.digging || this.input.jumping,
      blink: wantsBlink,
    });
    this.playBattle(battle);
    this.placeInBattle(session, look, dt);
    const facing = view.object.quaternion.clone().invert().multiply(this.camera.quaternion);
    view.update(step, battle, facing);
    this.space!.watchFrom(this.camera.position, battle.velocity, dt);

    if (battle.bonuses.revealHidden) {
      for (const enemy of battle.enemies) {
        if (!enemy.isDiving || enemy.position.z > -8) continue;
        this.markers.show(`diver-${enemy.id}`, {
          text: this.options.diverLabel(),
          at: view.object.localToWorld(enemy.position.clone()),
          lift: 7,
          camera: this.camera,
          kind: 'danger',
        });
      }
    }

    if (battle.isOver && !session.isReported) {
      session.isReported = true;
      const { stage, wave, wavesCleared, score } = battle;
      this.options.onBattleResult({ outcome: stage === 'lost' ? 'lost' : 'cleared', wave, wavesCleared, score });
    }
  }

  private playBattle(battle: Battle): void {
    for (const event of battle.events) {
      const pitch = 0.92 + Math.random() * 0.16;
      switch (event.type) {
        case 'fire':
          this.audio.play('blaster', { volume: 0.28, rate: pitch });
          break;
        case 'hit':
          this.audio.play('hit', { volume: 0.22, rate: pitch * 1.5 });
          break;
        case 'enemy-fire':
          this.audio.play('enemy-blaster', { volume: 0.3, rate: pitch });
          break;
        case 'dive':
          this.audio.play('target', { volume: 0.5, rate: 0.7 });
          break;
        case 'kill':
          this.audio.play('explosion', { volume: 0.6, rate: pitch });
          this.shake = Math.max(this.shake, 0.2);
          this.options.onBattleHit('enemy');
          break;
        case 'blink':
          this.audio.play('warp', { volume: 0.5, rate: 2.2 });
          break;
        case 'hurt':
          this.audio.play('hull-hit');
          this.shake = 1.1;
          this.options.onBattleHit('player');
          break;
        case 'lost':
          this.audio.play('explosion', { rate: 0.6 });
          this.shake = 2;
          break;
        case 'cleared':
          this.audio.play('pickup-rare', { volume: 0.8 });
          break;
      }
    }
  }

  private placeInBattle({ battle, view }: BattleSession, look: { x: number; y: number }, dt: number): void {
    const jolt = this.shake * 0.02;
    const lean = this.reducedMotion.matches ? 0 : battle.velocity.x * -0.004;
    this.camera.rotation.set(
      battle.pitch + this.jitter(1) * jolt,
      battle.yaw + this.jitter(2) * jolt,
      lean + this.jitter(3) * jolt,
    );
    this.camera.quaternion.premultiply(view.object.quaternion);
    view.object.localToWorld(this.camera.position.copy(battle.position));
    this.camera.updateMatrixWorld();

    this.lookSway.x = THREE.MathUtils.damp(this.lookSway.x, THREE.MathUtils.clamp(look.x * 0.01, -1, 1), 9, dt);
    this.lookSway.y = THREE.MathUtils.damp(this.lookSway.y, THREE.MathUtils.clamp(look.y * 0.01, -1, 1), 9, dt);
    const { x, y } = this.lookSway;
    this.cockpit.rotation.set(y * 0.03, x * 0.04, 0);
    this.stick?.rotation.set(y * 0.25, 0, -x * 0.25 - this.input.moveX * 0.12);
    this.throttle?.rotation.set(this.input.moveY * -0.3, 0, 0);
    this.setFov(SPACE_FOV);
  }

  private battleHud(): BattleHud | null {
    if (!this.session) return null;
    const { battle, view } = this.session;
    const { wave, score, hull, maxHull, blinkCharge } = battle;
    let arrow: number | null = null;
    let nearest = Infinity;
    for (const { position } of battle.enemies) {
      const inView = view.object.localToWorld(position.clone()).applyMatrix4(this.camera.matrixWorldInverse);
      const distance = inView.length();
      const { x, y, z } = inView.clone().applyMatrix4(this.camera.projectionMatrix);
      if (inView.z < 0 && z < 1 && Math.abs(x) < 0.95 && Math.abs(y) < 0.95) {
        arrow = null;
        break;
      }
      if (distance >= nearest) continue;
      nearest = distance;
      arrow = Math.atan2(inView.x, inView.y);
    }
    return {
      wave,
      score,
      hull,
      maxHull,
      arrow,
      enemies: battle.enemies.length,
      hasTarget: battle.target !== null,
      blink: blinkCharge,
    };
  }

  // -------------------------------------------------------------------------
  // On foot
  // -------------------------------------------------------------------------

  private updateSurface(dt: number): void {
    const surface = this.surface!;
    const look = this.input.takeLook();
    this.yaw -= look.x * LOOK_SPEED;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * LOOK_SPEED, -1.5, 1.5);

    this.walk(dt, surface);
    this.updateFootCamera(dt, look);

    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    this.aimed = surface.aimedDeposit(this.camera.position, direction, REACH);
    this.updateDig(surface);

    for (const action of this.input.takeActions()) {
      // A running dig still has to report back, so the ship waits for it.
      if (action === 'interact' && this.canBoard() && !this.loadout.isMining) {
        this.enter('ascent');
        return;
      }
    }

    if (this.shipDistance() > 18) {
      this.markers.show('ship', {
        text: `${this.options.shipLabel()} · ${formatDistance(this.shipDistance())}`,
        at: surface.ship.position,
        lift: 5,
        camera: this.camera,
        kind: 'ship',
      });
    }
    if (this.loadout.equipment.includes('scanner')) this.markRareDeposits(surface);
  }

  private walk(dt: number, surface: SurfaceScene): void {
    const { biome } = surface;
    const running = this.input.boosting;
    const speed = running ? RUN_SPEED : WALK_SPEED;
    const wish = new THREE.Vector3(this.input.moveX, 0, -this.input.moveY);
    if (wish.lengthSq() > 1) wish.normalize();
    wish.multiplyScalar(speed).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw);
    const grip = this.onGround ? (biome.liquid?.contact === 'solid' && this.isOnLiquid(surface) ? 1.6 : 11) : 2.4;
    this.velocity.x = THREE.MathUtils.damp(this.velocity.x, wish.x, grip, dt);
    this.velocity.z = THREE.MathUtils.damp(this.velocity.z, wish.z, grip, dt);

    if (this.input.jumping && this.onGround) {
      this.velocity.y = JUMP_SPEED;
      this.onGround = false;
      this.audio.play('jump', { volume: 0.6 });
    }
    const hasJetpack = this.loadout.equipment.includes('jetpack');
    this.jetpackOn = hasJetpack && this.input.jumping && !this.onGround && this.velocity.y < 7 && this.fuel > 0;
    if (this.jetpackOn) {
      this.velocity.y += JETPACK_LIFT * dt;
      this.fuel = Math.max(0, this.fuel - dt / JETPACK_BURN_S);
    } else if (this.onGround) {
      this.fuel = Math.min(1, this.fuel + dt / JETPACK_REFILL_S);
    }
    this.velocity.y -= biome.gravity * dt;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    surface.collide(this.position, this.position.y);
    this.position.y += this.velocity.y * dt;

    const floor = this.floorAt(surface);
    const wasFalling = -this.velocity.y;
    // Staying glued to gentle slopes avoids hopping down every hill.
    const snap = this.onGround && this.velocity.y <= 0 ? 0.45 : 0;
    if (this.position.y <= floor + snap) {
      if (!this.onGround && wasFalling > 2.5) {
        this.audio.play('land', { volume: Math.min(1, wasFalling / 12) });
        this.shake = Math.max(this.shake, Math.min(0.5, wasFalling / 30));
      }
      this.position.y = floor;
      this.velocity.y = 0;
      this.onGround = true;
      if (biome.liquid?.contact === 'burn' && this.isOnLiquid(surface)) this.scald();
    } else {
      this.onGround = false;
    }

    const pace = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.onGround && pace > 0.8) {
      const before = Math.floor(this.stride);
      this.stride += (pace * dt) / (running ? 2.9 : 2);
      if (Math.floor(this.stride) !== before) {
        const step = 1 + Math.floor(Math.random() * 4);
        this.audio.play(`step-${step}`, { volume: 0.7, rate: 0.92 + Math.random() * 0.16 });
      }
    }
  }

  private isOnLiquid(surface: SurfaceScene): boolean {
    const { liquid } = surface.biome;
    return liquid !== null && surface.heightAt(this.position.x, this.position.z) < liquid.level;
  }

  private floorAt(surface: SurfaceScene): number {
    const ground = surface.heightAt(this.position.x, this.position.z);
    const { liquid } = surface.biome;
    if (!liquid) return ground;
    return Math.max(ground, liquid.contact === 'wade' ? liquid.level - 0.8 : liquid.level);
  }

  /** Lava does not kill, it throws you back up towards higher ground. */
  private scald(): void {
    const surface = this.surface!;
    const { x, z } = this.position;
    const slope = new THREE.Vector3(
      surface.heightAt(x + 4, z) - surface.heightAt(x - 4, z),
      0,
      surface.heightAt(x, z + 4) - surface.heightAt(x, z - 4),
    );
    if (slope.lengthSq() > 1e-4) slope.normalize();
    this.velocity.set(slope.x * 8, 6.5, slope.z * 8);
    this.onGround = false;
    this.shake = 0.9;
    this.audio.play('hazard-eruption', { volume: 0.45, rate: 1.4 });
  }

  private updateFootCamera(dt: number, look: { x: number; y: number }): void {
    const pace = this.onGround ? Math.min(1, Math.hypot(this.velocity.x, this.velocity.z) / RUN_SPEED) : 0;
    const bob = Math.abs(Math.sin(this.stride * Math.PI)) * 0.09 * pace;
    this.camera.position.set(this.position.x, this.position.y + EYE_HEIGHT + bob, this.position.z);
    const jolt = this.shake * 0.035;
    this.camera.rotation.set(
      this.pitch + this.jitter(1) * jolt,
      this.yaw + this.jitter(2) * jolt,
      this.jitter(3) * jolt,
    );
    this.camera.updateMatrixWorld();
    this.setFov(SURFACE_FOV + pace * 5);

    // The tool lags a little behind the view, and swings while digging.
    this.lookSway.x = THREE.MathUtils.damp(this.lookSway.x, THREE.MathUtils.clamp(look.x * 0.002, -0.09, 0.09), 9, dt);
    this.lookSway.y = THREE.MathUtils.damp(this.lookSway.y, THREE.MathUtils.clamp(look.y * 0.002, -0.09, 0.09), 9, dt);
    const portrait = Math.min(1, this.camera.aspect);
    this.hand.position.set(
      0.34 * portrait - this.lookSway.x + Math.sin(this.stride * Math.PI) * 0.012 * pace,
      -0.33 + this.lookSway.y - bob * 0.25,
      -0.62,
    );
    let swing = 0;
    if (this.dig) {
      if (this.tool?.name === 'tool-pickaxe') {
        const beat = ((performance.now() - this.dig.startedAt) % 500) / 500;
        swing = beat < 0.6 ? 0.55 * (beat / 0.6) : 0.55 - 1.25 * Math.sin(((beat - 0.6) / 0.4) * Math.PI);
      } else {
        this.hand.position.x += this.jitter(4) * 0.004;
        this.hand.position.y += this.jitter(5) * 0.004;
      }
      if (this.tool?.bit) this.tool.bit.rotation.z += dt * 38;
    }
    this.hand.rotation.set(swing, this.lookSway.x * 1.5, 0);
  }

  private updateDig(surface: SurfaceScene): void {
    const now = performance.now();
    if (this.dig) {
      const { view } = this.dig;
      const { deposit } = view;
      const point = new THREE.Vector3(deposit.x, deposit.y + 0.75 * deposit.scale, deposit.z);
      const toCamera = this.camera.position.clone().sub(point).normalize();
      point.addScaledVector(toCamera, 0.55 * deposit.scale);
      if (this.tool?.name === 'tool-pickaxe') {
        surface.beam.hide();
      } else {
        const from = new THREE.Vector3();
        (this.tool?.muzzle ?? this.hand).getWorldPosition(from);
        surface.beam.show(from, point, this.tool?.name === 'tool-quantum' ? '#b266ff' : '#3dfbe0', this.time);
      }
      if (now >= this.dig.nextHit) {
        this.dig.nextHit += this.tool?.name === 'tool-pickaxe' ? 500 : 180;
        view.shake = 1;
        surface.chips.burst(point, new THREE.Color(DEPOSIT_LOOKS[deposit.resourceId].color), 4, 2.6);
        if (this.tool?.name === 'tool-pickaxe') this.audio.play('hit', { rate: 0.9 + Math.random() * 0.2 });
      }
      // The answer normally arrives first. This only covers a lost one.
      if (now - this.dig.startedAt > this.dig.duration + 1500) this.dig = null;
      return;
    }
    surface.beam.hide();
    if (!this.input.digging || !this.aimed || this.loadout.isMining) return;
    if (this.loadout.isCargoFull) {
      if (now - this.deniedAt > 1500) {
        this.deniedAt = now;
        this.audio.play('denied');
        this.options.onCargoFull();
      }
      return;
    }
    const firstHit = this.tool?.name === 'tool-pickaxe' ? 400 : 60;
    this.dig = {
      view: this.aimed,
      startedAt: now,
      duration: mineCooldown(this.loadout.equipment),
      nextHit: now + firstHit,
    };
    this.options.onDig(this.aimed.deposit.resourceId);
  }

  private markRareDeposits(surface: SurfaceScene): void {
    for (const { deposit, isRare } of surface.deposits.values()) {
      if (!isRare) continue;
      const at = new THREE.Vector3(deposit.x, deposit.y, deposit.z);
      const distance = at.distanceTo(this.position);
      if (distance > SCANNER_RANGE || distance < REACH) continue;
      this.markers.show(`rare-${deposit.key}`, {
        text: `${this.options.itemLabel(deposit.resourceId)} · ${formatDistance(distance)}`,
        at,
        lift: 2.2,
        camera: this.camera,
        kind: 'rare',
      });
    }
  }

  private shipDistance(): number {
    return Math.hypot(this.position.x, this.position.z);
  }

  private canBoard(): boolean {
    if (this.phase !== 'surface' || !this.surface) return false;
    return this.shipDistance() < BOARD_RANGE && this.position.y - this.surface.ship.position.y < 3;
  }

  // -------------------------------------------------------------------------
  // Shared
  // -------------------------------------------------------------------------

  private updateSurfaceWorld(dt: number): void {
    if (!this.surface || this.scenePass.scene !== this.surface.scene) return;
    this.surface.update(
      dt,
      this.time,
      this.position,
      this.camera,
      this.renderer.domElement.height,
      this.loadout.equipment.includes('scanner'),
    );
  }

  private updateLoops(): void {
    const { phase } = this;
    const usesDrill = this.tool?.name === 'tool-electric' || this.tool?.name === 'tool-quantum';
    const beaming = this.dig !== null && this.tool?.name !== 'tool-pickaxe';
    this.audio.setLoop('laser', beaming && !usesDrill ? 0.5 : 0);
    this.audio.setLoop('drill', beaming && usesDrill ? 0.6 : 0);
    this.audio.setLoop('jetpack', phase === 'surface' && this.jetpackOn ? 0.7 : 0);

    let engine = 0;
    let rate = 1;
    if (phase === 'space' || phase === 'warp' || phase === 'entry') {
      const speed = this.space!.velocity.length();
      engine = 0.12 + Math.min(0.55, speed / 700);
      rate = 0.6 + Math.min(1, speed / 550);
    } else if (phase === 'descent') {
      engine = 0.6 * Math.max(0, 1 - Math.max(0, this.phaseTime - DESCENT_S) * 1.2);
      rate = 1.1 - 0.4 * Math.min(1, this.phaseTime / DESCENT_S);
    } else if (phase === 'ascent') {
      engine = 0.7;
      rate = 0.8 + 0.6 * Math.min(1, this.phaseTime / ASCENT_S);
    } else if (phase === 'battle') {
      const speed = this.session!.battle.velocity.length();
      engine = 0.18 + speed / 120;
      rate = 0.8 + speed / 60;
    }
    this.audio.setLoop('engine', engine, rate);
  }

  private hud(): Hud {
    const { phase, aimed } = this;
    const onFoot = phase === 'surface';
    const inSpace = phase === 'space';
    const angle = Math.atan2(-this.position.x, this.position.z) + this.yaw;
    return {
      phase: this.surface ? phase : 'loading',
      planetId: this.planetId,
      prompt: this.canBoard() ? 'board' : inSpace && this.navigation?.canLand ? 'land' : null,
      deposit:
        onFoot && aimed
          ? {
              resourceId: aimed.deposit.resourceId,
              charges: aimed.deposit.charges,
              maxCharges: aimed.deposit.maxCharges,
            }
          : null,
      dig: this.dig ? Math.min(1, (performance.now() - this.dig.startedAt) / this.dig.duration) : null,
      ship: onFoot ? { distance: this.shipDistance(), angle } : null,
      fuel: onFoot && this.loadout.equipment.includes('jetpack') ? this.fuel : null,
      speed: inSpace ? this.space!.velocity.length() : 0,
      navigation: inSpace && this.navigation
        ? { planetId: this.navigation.planetId, distance: this.navigation.distance }
        : null,
      canWarp: this.canWarp(),
      course: inSpace ? this.courseGuide() : null,
      flight: this.flight(),
      battle: phase === 'battle' ? this.battleHud() : null,
    };
  }

  private courseGuide(): Hud['course'] {
    const target = this.space!.planets.find(p => p.id === this.course);
    if (!target) return null;
    const { position, orientation } = this.space!;
    const offset = target.position.clone().sub(position);
    const distance = Math.max(0, offset.length() - target.radius);
    offset.applyQuaternion(orientation.clone().invert());
    return { planetId: target.id, distance, angle: turnArrow(offset.x, offset.y, offset.z) };
  }

  private flight(): Hud['flight'] {
    if (!this.space || (this.phase !== 'space' && this.phase !== 'warp' && this.phase !== 'entry')) return null;
    const { position, heading } = this.space;
    return { x: position.x, y: position.y, z: position.z, forwardX: heading.x, forwardZ: heading.z };
  }

  /** Smooth pseudo-random value in [-1, 1] for shakes. */
  private jitter(channel: number): number {
    if (this.reducedMotion.matches) return 0;
    return Math.sin(this.time * (47 + channel * 13.7)) * Math.sin(this.time * (31 + channel * 7.3) + channel);
  }

  private setFov(fov: number): void {
    // Narrow screens would see very little with the same vertical angle.
    const wanted = this.camera.aspect < 1 ? fov + 8 : fov;
    if (Math.abs(this.camera.fov - wanted) < 0.01) return;
    this.camera.fov = wanted;
    this.camera.updateProjectionMatrix();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.options.container;
    if (!width || !height) return;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.markers.resize(width, height);
  }

  /** Trades sharpness for smoothness when frames stay slow for two seconds. */
  private adaptQuality(elapsed: number): void {
    const isSteadyPhase = this.phase === 'surface' || this.phase === 'space' || this.phase === 'battle';
    if (!isSteadyPhase || this.phaseTime < 2 || elapsed > 0.5) return;
    this.slowTime = elapsed > 1 / 40 ? this.slowTime + elapsed : Math.max(0, this.slowTime - elapsed * 2);
    if (this.slowTime < 2) return;
    this.slowTime = 0;
    if (this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio * 0.75);
    } else if (this.bloom.enabled) {
      this.bloom.enabled = false;
    } else if (this.pixelRatio > 0.65) {
      this.pixelRatio = 0.65;
    } else {
      return;
    }
    this.resize();
  }

  private readonly onVisibility = () => {
    this.audio.setSuspended(document.hidden);
  };
}

/** Whether the player asked the browser to use less data. */
function savesData(): boolean {
  return (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

function formatDistance(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}
