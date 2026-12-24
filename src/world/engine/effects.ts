/**
 * @fileoverview Small GPU effects shared by both scenes: endless drifting
 * particles, speed streaks, debris bursts and the mining beam.
 *
 * @module effects
 */

import * as THREE from 'three';
import type { Biome } from '../biomes';

/** Particles that wrap around the camera, so a small cloud looks endless. */
export class Drift {
  readonly object: THREE.Points;
  private readonly material: THREE.ShaderMaterial;

  constructor(config: Biome['particles']) {
    const box = 36;
    const positions = new Float32Array(config.count * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = Math.random() * box;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: config.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uBox: { value: box },
        uSize: { value: config.size },
        uScale: { value: 800 },
        uColor: { value: new THREE.Color(config.color) },
        uVelocity: { value: new THREE.Vector3(...config.velocity) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime, uBox, uSize, uScale;
        uniform vec3 uVelocity;
        varying float vFade;
        void main() {
          vec3 sway = 0.4 * sin(uTime * vec3(0.7, 0.5, 0.6) + position.yzx);
          vec3 p = position + uVelocity * uTime + sway;
          p = mod(p - cameraPosition, uBox) - 0.5 * uBox + cameraPosition;
          vec4 view = viewMatrix * vec4(p, 1.0);
          float d = -view.z;
          vFade = smoothstep(0.5 * uBox, 0.3 * uBox, d) * smoothstep(0.3, 1.5, d);
          gl_Position = projectionMatrix * view;
          gl_PointSize = uSize * uScale / max(d, 0.1);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vFade;
        void main() {
          float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)) * vFade;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a * 0.85);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.object = new THREE.Points(geometry, this.material);
    this.object.frustumCulled = false;
  }

  update(time: number, pixelHeight: number): void {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uScale.value = pixelHeight * 0.7;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

/** Dust lines around the ship that stretch with speed. */
export class Streaks {
  readonly object: THREE.LineSegments;
  private readonly material: THREE.ShaderMaterial;

  constructor(count = 700, box = 420) {
    const positions = new Float32Array(count * 6);
    const ends = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const p = [Math.random() * box, Math.random() * box, Math.random() * box];
      positions.set([...p, ...p], i * 6);
      ends[i * 2 + 1] = 1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBox: { value: box }, uTrail: { value: new THREE.Vector3() }, uAlpha: { value: 0.3 } },
      vertexShader: /* glsl */ `
        attribute float aEnd;
        uniform float uBox;
        uniform vec3 uTrail;
        varying float vFade;
        void main() {
          vec3 p = mod(position - cameraPosition, uBox) - 0.5 * uBox;
          vFade = smoothstep(0.5 * uBox, 0.2 * uBox, length(p)) * smoothstep(6.0, 25.0, length(p)) * (1.0 - aEnd * 0.8);
          vec4 view = viewMatrix * vec4(p + cameraPosition + uTrail * aEnd, 1.0);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha;
        varying float vFade;
        void main() { gl_FragColor = vec4(vec3(0.7, 0.85, 1.0), vFade * uAlpha); }`,
    });
    this.object = new THREE.LineSegments(geometry, this.material);
    this.object.frustumCulled = false;
  }

  update(velocity: THREE.Vector3): void {
    this.material.uniforms.uTrail.value.copy(velocity).multiplyScalar(-0.045).addScalar(0.15);
    this.material.uniforms.uAlpha.value = 0.25 + Math.min(0.5, velocity.length() / 900);
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

const MAX_CHIPS = 160;

/** Bouncing debris, plus chips that fly to the player as picked-up loot. */
export class Chips {
  readonly object: THREE.InstancedMesh;
  private readonly chips: {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    size: number;
    life: number;
    homing: boolean;
  }[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3(0.6, 0.7, 0.4).normalize();
  private readonly scale = new THREE.Vector3();
  private cursor = 0;

  constructor() {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.6, flatShading: true });
    this.object = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), material, MAX_CHIPS);
    this.object.frustumCulled = false;
    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chips.push({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), size: 0, life: 0, homing: false });
      this.object.setColorAt(i, new THREE.Color('white'));
    }
  }

  burst(origin: THREE.Vector3, color: THREE.Color, count: number, speed: number, homing = false): void {
    for (let i = 0; i < count; i++) {
      const index = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_CHIPS;
      const chip = this.chips[index];
      chip.position.copy(origin);
      chip.velocity
        .set(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5)
        .multiplyScalar(speed * (0.6 + Math.random() * 0.8));
      chip.size = (homing ? 0.07 : 0.045) * (0.6 + Math.random());
      chip.life = homing ? 1.1 : 0.8 + Math.random() * 0.6;
      chip.homing = homing;
      this.object.setColorAt(index, color);
    }
    this.object.instanceColor!.needsUpdate = true;
  }

  update(dt: number, gravity: number, player: THREE.Vector3): void {
    this.chips.forEach((chip, i) => {
      if (chip.life > 0) {
        chip.life -= dt;
        if (chip.homing && chip.life < 0.8) {
          const pull = 1 - Math.exp(-dt * 9);
          chip.position.lerp(player, pull);
          if (chip.position.distanceToSquared(player) < 0.2) chip.life = 0;
        } else {
          chip.velocity.y -= gravity * dt;
          chip.position.addScaledVector(chip.velocity, dt);
        }
      }
      const size = chip.life > 0 ? chip.size * Math.min(1, chip.life * 4) : 0;
      this.rotation.setFromAxisAngle(this.axis, chip.life * 9 + i);
      this.matrix.compose(chip.position, this.rotation, this.scale.setScalar(size));
      this.object.setMatrixAt(i, this.matrix);
    });
    this.object.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
    this.object.dispose();
  }
}

/** Glowing beam between two world points. */
export class Beam {
  readonly object: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  private readonly direction = new THREE.Vector3();

  constructor() {
    const geometry = new THREE.CylinderGeometry(1, 0.5, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.object = new THREE.Mesh(geometry, material);
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  show(from: THREE.Vector3, to: THREE.Vector3, color: string, time: number): void {
    this.object.visible = true;
    this.object.material.color.set(color).multiplyScalar(2.5);
    const width = 0.012 + 0.006 * Math.sin(time * 60);
    this.object.position.copy(from);
    this.object.scale.set(width, width, this.direction.subVectors(to, from).length());
    this.object.lookAt(to);
  }

  hide(): void {
    this.object.visible = false;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.object.material.dispose();
  }
}

/** Rim-lit shell around a planet. */
export function createAtmosphere(radius: number, color: string, sun: THREE.Vector3): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uSun: { value: sun.clone().normalize() } },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vView;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uSun;
      varying vec3 vNormalW, vView;
      void main() {
        float rim = clamp(-dot(vNormalW, vView), 0.0, 1.0);
        float glow = pow(rim * 1.7, 3.0);
        float lit = smoothstep(-0.4, 0.6, dot(vNormalW, uSun));
        gl_FragColor = vec4(uColor * glow * (0.08 + lit), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(radius * 1.12, 64, 48), material);
}
