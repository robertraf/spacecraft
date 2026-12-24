/**
 * @fileoverview Draws the 3D scene with antialiased edges for the composer.
 *
 * Only this pass is multisampled. Giving the composer multisampled buffers
 * instead makes bloom resolve them a second time, which nearly doubles the GPU
 * time of a frame.
 *
 * @module ScenePass
 */

import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';

export class ScenePass extends Pass {
  scene = new THREE.Scene();

  private readonly target: THREE.WebGLRenderTarget;
  private readonly copy = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, opacity: { value: 1 } },
    vertexShader: CopyShader.vertexShader,
    fragmentShader: CopyShader.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.copy);

  constructor(private readonly camera: THREE.Camera, samples: number) {
    super();
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, resolveDepthBuffer: false });
    this.copy.uniforms.tDiffuse.value = this.target.texture;
  }

  override setSize(width: number, height: number): void {
    this.target.setSize(width, height);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.target.dispose();
    this.copy.dispose();
    this.quad.dispose();
  }
}
