/**
 * @fileoverview Shapes of the enemies, built in code. Each planet has a light
 * and a heavy one, in the order of `PLANET_ENEMIES`.
 *
 * They are about ten metres wide and face +Z, towards the player.
 *
 * @module enemies
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Vec = [number, number, number];

interface Part {
  geometry: THREE.BufferGeometry;
  color: string;
  /** Lit by itself, without shading. */
  glows?: boolean;
  at?: Vec;
  turn?: Vec;
  scale?: Vec;
}

export interface EnemyLook {
  /** Colour of its lights, shots and explosion. */
  color: string;
  hull: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
}

const DARK = '#2b3038';

function repeat(count: number, part: (angle: number, i: number) => Part): Part[] {
  return Array.from({ length: count }, (_, i) => part((i / count) * Math.PI * 2, i));
}

function mirrored(part: Part & { at: Vec }): Part[] {
  const { at: [x, y, z], turn: [a, b, c] = [0, 0, 0] } = part;
  return [part, { ...part, geometry: part.geometry.clone(), at: [-x, y, z], turn: [a, -b, -c] }];
}

const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const ball = (radius: number, detail = 1) => new THREE.IcosahedronGeometry(radius, detail);
const cone = (radius: number, height: number, sides = 5) => new THREE.ConeGeometry(radius, height, sides);
const lathe = (points: [number, number][], sides = 16) =>
  new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), sides);

const SHAPES: Record<string, [color: string, parts: () => Part[]][]> = {
  'terra-nova': [
    // Raider with swept wings and a single eye.
    ['#b46bff', () => [
      { geometry: new THREE.OctahedronGeometry(2.2), color: '#6d5a8c', scale: [1, 0.7, 1.7] },
      ...mirrored({ geometry: box(4.6, 0.35, 2.2), color: '#56467a', at: [3, 0.5, -0.8], turn: [0, 0.45, 0.28] }),
      ...mirrored({ geometry: cone(0.5, 3.4), color: DARK, at: [5, 1.1, 0.6], turn: [Math.PI / 2, 0, 0] }),
      { geometry: ball(0.95), color: '#b46bff', glows: true, at: [0, 0.3, 2.5] },
      ...mirrored({ geometry: box(0.35, 0.35, 1.6), color: '#b46bff', glows: true, at: [5, 1.1, 1.6] }),
    ]],
    // Saucer with a glass dome.
    ['#7dff8a', () => [
      { geometry: lathe([[0, -1], [2.2, -0.9], [5.2, 0], [2.6, 0.8], [0, 0.9]]), color: '#8c97a6' },
      { geometry: lathe([[5, -0.35], [5.5, 0], [5, 0.35]]), color: DARK },
      { geometry: ball(1.9, 2), color: '#4fbf63', glows: true, at: [0, 0.9, 0], scale: [1, 0.8, 1] },
      ...repeat(8, angle => ({
        geometry: ball(0.42),
        color: '#7dff8a',
        glows: true,
        at: [Math.cos(angle) * 4.1, -0.5, Math.sin(angle) * 4.1],
      })),
    ]],
  ],
  volcanus: [
    // Living flame: a burning core inside a crown of spikes.
    ['#ff8a2e', () => [
      { geometry: ball(2, 1), color: '#ff8a2e', glows: true },
      ...repeat(7, angle => ({
        geometry: cone(0.9, 4.2),
        color: '#5b241a',
        at: [Math.sin(angle) * 3, Math.cos(angle) * 3, 0],
        turn: [0, 0, -angle],
      })),
      { geometry: cone(1.1, 3.5), color: '#7a3020', at: [0, 0, -2.4], turn: [-Math.PI / 2, 0, 0] },
    ]],
    // Meteor in plates of rock over molten stone.
    ['#ffc04a', () => [
      { geometry: ball(3.1, 1), color: '#ff6a1f', glows: true },
      ...repeat(6, (angle, i) => ({
        geometry: new THREE.DodecahedronGeometry(2.2),
        color: i % 2 ? '#4a3a38' : '#5d4742',
        at: [Math.cos(angle) * 2.5, Math.sin(angle) * 2.5, i % 2 ? 1 : -0.8],
        turn: [angle, i, 0],
      })),
      { geometry: new THREE.DodecahedronGeometry(2.4), color: '#4a3a38', at: [0, 0, -2.2] },
    ]],
  ],
  glacius: [
    // Star of ice shards.
    ['#9fe8ff', () => [
      ...repeat(6, angle => ({
        geometry: new THREE.OctahedronGeometry(1),
        color: '#b9dcf0',
        at: [Math.sin(angle) * 2.9, Math.cos(angle) * 2.9, 0],
        turn: [0, 0, -angle],
        scale: [0.75, 2.5, 0.75],
      })),
      { geometry: new THREE.OctahedronGeometry(1.5), color: '#9fe8ff', glows: true, scale: [1, 1, 1.6] },
    ]],
    // Block of ice with something awake inside.
    ['#58a8ff', () => [
      { geometry: box(5.4, 5.4, 5.4), color: '#7fb4d6', turn: [0.3, 0.5, 0] },
      { geometry: box(3.6, 3.6, 3.6), color: '#a9d4ea', at: [2.6, 2.3, -0.5], turn: [0.7, 0.2, 0.5] },
      { geometry: box(2.8, 2.8, 2.8), color: '#a9d4ea', at: [-3, -1.9, 0.3], turn: [0.1, 0.9, 0.4] },
      ...mirrored({ geometry: ball(0.75), color: '#58a8ff', glows: true, at: [1.35, 0.3, 3.5] }),
    ]],
  ],
  verdantis: [
    // Carnivorous flower.
    ['#c6ff5a', () => [
      ...repeat(6, angle => ({
        geometry: ball(1, 1),
        color: '#3f8f4c',
        at: [Math.sin(angle) * 3, Math.cos(angle) * 3, 0.3],
        turn: [0, 0, -angle],
        scale: [1.25, 2.3, 0.4],
      })),
      { geometry: cone(1.5, 5, 7), color: '#2c6338', at: [0, 0, -2.4], turn: [-Math.PI / 2, 0, 0] },
      { geometry: ball(1.5), color: '#c6ff5a', glows: true, at: [0, 0, 0.6] },
    ]],
    // Floating mushroom with glowing spots.
    ['#ff6fb0', () => [
      { geometry: lathe([[0, 3.1], [2.4, 2.6], [4.4, 1], [4.7, 0], [3.4, -0.3], [0, 0]]), color: '#a83a5e' },
      { geometry: lathe([[1.5, 0], [1.1, -2], [1.7, -3.6], [0, -4]], 10), color: '#d9cbb0' },
      ...repeat(5, angle => ({
        geometry: ball(0.7),
        color: '#ff9ac8',
        glows: true,
        at: [Math.sin(angle) * 3.1, 1.95, Math.cos(angle) * 3.1],
      })),
      ...mirrored({ geometry: ball(0.4), color: '#ff6fb0', glows: true, at: [0.65, -1.4, 1.2] }),
    ]],
  ],
  nebulon: [
    // Ring station with a suspended core.
    ['#ff5ce1', () => [
      { geometry: new THREE.TorusGeometry(4.3, 0.75, 6, 18), color: '#6d7488' },
      ...repeat(3, angle => ({
        geometry: box(0.6, 3.4, 0.6),
        color: DARK,
        at: [Math.sin(angle) * 2.6, Math.cos(angle) * 2.6, 0],
        turn: [0, 0, -angle],
      })),
      { geometry: ball(1.5, 2), color: '#ff5ce1', glows: true },
      ...repeat(6, angle => ({
        geometry: box(0.8, 0.5, 0.5),
        color: '#ff5ce1',
        glows: true,
        at: [Math.sin(angle + 0.5) * 4.3, Math.cos(angle + 0.5) * 4.3, 0.75],
        turn: [0, 0, -angle - 0.5],
      })),
    ]],
    // Four-armed maintenance robot gone rogue.
    ['#5ad1ff', () => [
      { geometry: box(3.4, 3, 2.8), color: '#8a90a3' },
      { geometry: box(2.4, 0.5, 2), color: DARK, at: [0, 1.7, 0] },
      ...mirrored({ geometry: box(3.6, 0.6, 0.7), color: '#5c6275', at: [3.1, 1.6, 0.2], turn: [0, 0, 0.6] }),
      ...mirrored({ geometry: box(3.6, 0.6, 0.7), color: '#5c6275', at: [3.1, -1.6, 0.2], turn: [0, 0, -0.6] }),
      ...mirrored({ geometry: cone(0.6, 2.4), color: DARK, at: [4.6, 2.7, 1], turn: [Math.PI / 2, 0, 0] }),
      ...mirrored({ geometry: cone(0.6, 2.4), color: DARK, at: [4.6, -2.7, 1], turn: [Math.PI / 2, 0, 0] }),
      { geometry: box(2.5, 0.65, 0.3), color: '#5ad1ff', glows: true, at: [0, 0.35, 1.45] },
    ]],
  ],
};

export function enemyLooks(planetId: string): EnemyLook[] {
  return (SHAPES[planetId] ?? SHAPES['terra-nova']).map(([color, build]) => {
    const parts = build();
    return {
      color,
      hull: merge(parts.filter(part => !part.glows)),
      glow: merge(parts.filter(part => part.glows)),
    };
  });
}

/** Joins the parts into one geometry that carries their colours. */
function merge(parts: Part[]): THREE.BufferGeometry {
  const pieces = parts.map(({ geometry, color, at = [0, 0, 0], turn = [0, 0, 0], scale = [1, 1, 1] }) => {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    geometry.dispose();
    piece.deleteAttribute('uv');
    piece.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...at),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
        new THREE.Vector3(...scale),
      ),
    );
    const { r, g, b } = new THREE.Color(color);
    const colors = new Float32Array(piece.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i);
    piece.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return piece;
  });
  const merged = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return merged;
}
