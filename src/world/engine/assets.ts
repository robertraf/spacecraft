/**
 * @fileoverview Loads models and textures from /assets. A file that fails to
 * load never stops the game: models resolve to null and textures to null, and
 * each caller decides what to do without it. The next request tries again.
 *
 * @module assets
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = `${import.meta.env.BASE_URL}assets/`;

export class Assets {
  private readonly gltf = new GLTFLoader();
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly models = new Map<string, Promise<THREE.Group | null>>();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();

  /** Shared template. Clone it before adding it to a scene more than once. */
  model(name: string): Promise<THREE.Group | null> {
    let pending = this.models.get(name);
    if (!pending) {
      pending = this.gltf.loadAsync(`${BASE}models/${name}.glb`).then(
        gltf => gltf.scene,
        error => {
          console.warn(`Model ${name} is unavailable`, error);
          this.models.delete(name);
          return null;
        },
      );
      this.models.set(name, pending);
    }
    return pending;
  }

  texture(name: string, options: { repeat?: boolean } = {}): Promise<THREE.Texture | null> {
    let pending = this.textures.get(name);
    if (!pending) {
      pending = this.textureLoader.loadAsync(`${BASE}textures/${name}.webp`).then(
        texture => {
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 8;
          texture.wrapS = THREE.RepeatWrapping;
          if (options.repeat) texture.wrapT = THREE.RepeatWrapping;
          return texture;
        },
        error => {
          console.warn(`Texture ${name} is unavailable`, error);
          this.textures.delete(name);
          return null;
        },
      );
      this.textures.set(name, pending);
    }
    return pending;
  }

  dispose(): void {
    for (const pending of this.models.values()) void pending.then(model => model && disposeTree(model));
    for (const pending of this.textures.values()) void pending.then(texture => texture?.dispose());
  }
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.geometry) return;
    mesh.geometry.dispose();
    for (const material of [mesh.material].flat()) material.dispose();
  });
}

/** First mesh in a model with its transforms baked in, ready for instancing. */
export function bakedMesh(root: THREE.Object3D): { geometry: THREE.BufferGeometry; material: THREE.Material } | null {
  root.updateMatrixWorld(true);
  let found: THREE.Mesh | null = null;
  root.traverse(object => {
    if (!found && (object as THREE.Mesh).isMesh) found = object as THREE.Mesh;
  });
  const mesh = found as THREE.Mesh | null;
  if (!mesh) return null;
  return {
    geometry: mesh.geometry.clone().applyMatrix4(mesh.matrixWorld),
    material: [mesh.material].flat()[0],
  };
}
