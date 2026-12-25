import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Assets } from './assets';
import { SurfaceScene } from './SurfaceScene';

const assets = {
  model: async () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())),
  texture: async () => null,
} as unknown as Assets;

describe('shadow map', () => {
  let surface: SurfaceScene;
  let time: number;
  const player = new THREE.Vector3();
  const camera = new THREE.PerspectiveCamera();

  /** Runs one frame and tells whether it drew the shadow map, as the renderer would. */
  const frame = () => {
    surface.update(1 / 60, (time += 1 / 60), player, camera, 270, false);
    let redrawn = false;
    surface.scene.traverse(object => {
      const { shadow } = object as THREE.DirectionalLight;
      if (!shadow) return;
      redrawn = shadow.autoUpdate || shadow.needsUpdate;
      shadow.needsUpdate = false;
    });
    return redrawn;
  };
  const nearestDeposit = () => [...surface.deposits.values()][0];

  beforeEach(async () => {
    time = 0;
    player.set(6, 0, 1.5);
    surface = await SurfaceScene.create('terra-nova', assets);
    expect(frame()).toBe(true);
    expect(frame()).toBe(false);
  });

  it('is kept while the player stands still or moves within a step', () => {
    player.add(new THREE.Vector3(0.2, 0.2, 0.2));
    expect(frame()).toBe(false);
  });

  it.each(['x', 'y', 'z'] as const)('is redrawn once after a step along %s', axis => {
    player[axis] += 0.75;
    expect(frame()).toBe(true);
    expect(frame()).toBe(false);
  });

  it('is redrawn when the ship appears or leaves', () => {
    for (const visible of [false, true]) {
      surface.ship.visible = visible;
      expect(frame()).toBe(true);
      expect(frame()).toBe(false);
    }
  });

  it('follows a deposit that shakes until it is upright again', () => {
    const view = nearestDeposit();
    view.shake = 1;
    let redraws = 0;
    while (frame()) redraws++;
    expect(redraws).toBeGreaterThan(15);
    expect(view.object.rotation.z).toBeCloseTo(0, 12);
  });

  it('is redrawn when a deposit shrinks and when it shatters', () => {
    const view = nearestDeposit();
    view.deposit.charges = 2;
    for (const shatters of [false, true]) {
      expect(surface.spendCharge(view)).toBe(shatters);
      expect(frame()).toBe(true);
      expect(frame()).toBe(false);
    }
  });

  it('only has casters that ask for a redraw when they change', () => {
    const known = new Set<THREE.Object3D>();
    for (const root of [surface.ship, ...[...surface.deposits.values()].map(view => view.object)]) {
      root.traverse(object => known.add(object));
    }
    const others: THREE.Object3D[] = [];
    surface.scene.traverse(object => {
      const isLight = (object as THREE.Light).isLight;
      if (object.castShadow && !isLight && !known.has(object)) others.push(object);
    });
    // The large and medium scenery.
    expect(others).toHaveLength(2);
    expect(others.every(object => (object as THREE.InstancedMesh).isInstancedMesh)).toBe(true);
  });
});
