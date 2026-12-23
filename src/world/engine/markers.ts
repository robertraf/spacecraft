/**
 * @fileoverview Text labels pinned to world positions, drawn as HTML so they
 * stay sharp at any resolution.
 *
 * @module markers
 */

import * as THREE from 'three';

interface MarkerOptions {
  text: string;
  at: THREE.Vector3;
  camera: THREE.Camera;
  kind: string;
  /** Metres above `at`. */
  lift?: number;
  color?: string;
}

export class Markers {
  readonly element: HTMLDivElement;
  private readonly nodes = new Map<string, { node: HTMLDivElement; used: boolean }>();
  private readonly projected = new THREE.Vector3();
  private width = 1;
  private height = 1;

  constructor(private readonly document: Document) {
    this.element = document.createElement('div');
    this.element.className = 'world-markers';
    this.element.setAttribute('aria-hidden', 'true');
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  begin(): void {
    for (const entry of this.nodes.values()) entry.used = false;
  }

  show(id: string, { text, at, camera, kind, lift = 0, color }: MarkerOptions): void {
    this.projected.copy(at);
    this.projected.y += lift;
    this.projected.project(camera);
    const { x, y, z } = this.projected;
    if (z > 1 || Math.abs(x) > 1.05 || Math.abs(y) > 1.05) return;

    let entry = this.nodes.get(id);
    if (!entry) {
      entry = { node: this.document.createElement('div'), used: true };
      this.element.append(entry.node);
      this.nodes.set(id, entry);
    }
    entry.used = true;
    const { node } = entry;
    const className = `world-marker ${kind}`;
    if (node.className !== className) node.className = className;
    if (node.textContent !== text) node.textContent = text;
    if (color) node.style.setProperty('--marker-color', color);
    const left = ((x + 1) / 2) * this.width;
    const top = ((1 - y) / 2) * this.height;
    node.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
  }

  /** Drops every label that was not shown this frame. */
  end(): void {
    for (const [id, entry] of this.nodes) {
      if (entry.used) continue;
      entry.node.remove();
      this.nodes.delete(id);
    }
  }
}
