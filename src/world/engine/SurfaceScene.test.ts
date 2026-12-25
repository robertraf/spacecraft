import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Assets } from './assets';
import { SurfaceScene } from './SurfaceScene';

const assets = {
  model: async (name: string) =>
    name.startsWith('prop-') ? new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry())) : null,
  texture: async () => null,
} as unknown as Assets;

/** Where the scenery that casts a shadow (the kind that blocks the player) stands. */
function solidScenery(surface: SurfaceScene): THREE.Vector3[] {
  const matrix = new THREE.Matrix4();
  return surface.scene.children
    .filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh && child.castShadow)
    .flatMap(mesh =>
      Array.from({ length: mesh.count }, (_, i) => {
        mesh.getMatrixAt(i, matrix);
        return new THREE.Vector3().setFromMatrixPosition(matrix);
      }),
    );
}

describe('walking into scenery', () => {
  it('blocks at ground level, lets a jetpack pass over, and never recomputes the ground', async () => {
    const surface = await SurfaceScene.create('verdantis', assets);
    const camera = new THREE.PerspectiveCamera();
    // The second spot replaces the scenery placed around the first one.
    for (const player of [new THREE.Vector3(6, 0, 1.5), new THREE.Vector3(400, 0, -300)]) {
      surface.update(0, 0, player, camera, 1, false);
      const scenery = solidScenery(surface);
      expect(scenery.length).toBeGreaterThan(50);
      const heightAt = vi.spyOn(surface, 'heightAt');
      for (const { x, y, z } of scenery) {
        const start = new THREE.Vector3(x + 0.3, y, z);
        surface.collide(start, y);
        expect(start.x).not.toBe(x + 0.3);
        const above = new THREE.Vector3(x + 0.3, y + 30, z);
        surface.collide(above, above.y);
        expect(above.x).toBe(x + 0.3);
      }
      expect(heightAt).not.toHaveBeenCalled();
      heightAt.mockRestore();
    }
  });
});
