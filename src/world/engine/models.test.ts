import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bakedMesh, gunzip } from './assets';

const FOLDER = 'public/assets/models/';
const names = readdirSync(FOLDER).map(file => file.replace('.glb.gz', ''));

function packed(name: string): ArrayBuffer {
  return Uint8Array.from(readFileSync(`${FOLDER}${name}.glb.gz`)).buffer;
}

async function load(name: string): Promise<THREE.Group> {
  return (await new GLTFLoader().parseAsync(await gunzip(packed(name)), '')).scene;
}

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  return root.getObjectsByProperty('isMesh', true) as THREE.Mesh[];
}

describe('packed models', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps every model', () => expect(names).toHaveLength(25));

  it('unpacks the same without DecompressionStream', async () => {
    const native = await gunzip(packed('ship'));
    vi.stubGlobal('DecompressionStream', undefined);
    expect(Buffer.from(await gunzip(packed('ship'))).equals(Buffer.from(native))).toBe(true);
  });

  it('passes on files the host already unpacked', async () => {
    const glb = await gunzip(packed('ore-rock'));
    expect(await gunzip(glb)).toBe(glb);
  });

  it('rejects a file that was cut short', async () => {
    await expect(gunzip(packed('ship').slice(0, 20_000))).rejects.toThrow();
  });

  it('keeps the parts the game looks up by name', async () => {
    const cockpit = await load('cockpit');
    expect(cockpit.getObjectByName('Stick')).toBeDefined();
    expect(cockpit.getObjectByName('Throttle')).toBeDefined();
    for (const name of names.filter(n => n.startsWith('tool-'))) {
      const tool = await load(name);
      expect(tool.getObjectByName('Muzzle')).toBeDefined();
      expect(!!tool.getObjectByName('Bit')).toBe(name === 'tool-electric' || name === 'tool-quantum');
    }
    for (const name of names.filter(n => n.startsWith('ore-'))) {
      const materials = meshes(await load(name)).map(mesh => (mesh.material as THREE.Material).name);
      expect(materials.sort()).toEqual(['Base', 'Ore']);
    }
  });

  // Integer positions would wrap or clamp when they are moved in place.
  it.each(names.filter(n => n.startsWith('prop-')))('%s survives being moved in place', async name => {
    const model = await load(name);
    model.position.set(3, -20, 7);
    model.rotation.y = 0.7;
    model.scale.setScalar(2.5);
    const [mesh] = meshes(model);
    const { geometry } = bakedMesh(model)!;
    const { position, normal } = geometry.attributes;
    const source = mesh.geometry.attributes;
    const turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    const wanted = new THREE.Vector3();
    const got = new THREE.Vector3();
    let worstPosition = 0;
    let worstNormal = 0;
    for (let i = 0; i < position.count; i++) {
      wanted.fromBufferAttribute(source.position, i).applyMatrix4(mesh.matrixWorld);
      worstPosition = Math.max(worstPosition, wanted.distanceTo(got.fromBufferAttribute(position, i)));
      wanted.fromBufferAttribute(source.normal, i).applyNormalMatrix(turn);
      worstNormal = Math.max(worstNormal, wanted.distanceTo(got.fromBufferAttribute(normal, i)));
    }
    expect(worstPosition).toBeLessThan(1e-4);
    expect(worstNormal).toBeLessThan(0.02);
  });
});
