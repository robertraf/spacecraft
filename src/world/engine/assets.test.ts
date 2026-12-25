import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLANETS } from '../../data/gameData';
import { SpaceScene } from './SpaceScene';
import { SurfaceScene } from './SurfaceScene';
import { Assets } from './assets';

afterEach(() => vi.restoreAllMocks());

describe('Assets', () => {
  it('shares one request for a file, and asks again after a failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const load = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('offline'));
    load.mockResolvedValue(new THREE.Texture());
    const assets = new Assets();

    expect(await Promise.all([assets.texture('space'), assets.texture('space')])).toEqual([null, null]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await assets.texture('space')).toBeInstanceOf(THREE.Texture);
    expect(await assets.texture('space')).toBeInstanceOf(THREE.Texture);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

/** Records what a scene asks for, with the options that shape the shared texture. */
function recorder() {
  const asked = new Set<string>();
  const assets = {
    model: async (name: string) => (asked.add(`model ${name}`), null),
    texture: async (name: string, options = {}) => (asked.add(`texture ${name} ${JSON.stringify(options)}`), null),
  } as unknown as Assets;
  return { asked, assets };
}

describe('SurfaceScene.prefetch', () => {
  it('leaves nothing to fetch when landing from space', async () => {
    for (const planet of PLANETS) {
      const ready = recorder();
      await SpaceScene.load(ready.assets);
      await ready.assets.model('ship');
      await SurfaceScene.prefetch(planet.id, ready.assets);

      const needed = recorder();
      (await SurfaceScene.create(planet.id, needed.assets)).dispose();
      expect([...needed.asked].filter(file => !ready.asked.has(file))).toEqual([]);
    }
  });
});
