/**
 * Shared helpers for the dynamic scene (cars, pedestrians, weather, signals,
 * easter eggs). Everything here is allocation free once warmed up.
 */
import * as THREE from 'three';

/** Scratch objects reused by the hot paths so `update()` never allocates. */
export const scratch = {
  pos: new THREE.Vector3(),
  quat: new THREE.Quaternion(),
  quat2: new THREE.Quaternion(),
  scale: new THREE.Vector3(),
  mat: new THREE.Matrix4(),
  color: new THREE.Color(),
  up: new THREE.Vector3(0, 1, 0),
};

/**
 * Disposes every geometry and material owned by `root`.
 * Safe to call on a group that was never populated.
 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
    if ('geometry' in obj) {
      const geo = obj.geometry;
      if (geo instanceof THREE.BufferGeometry) geo.dispose();
    }
    if ('material' in obj) {
      const mat = obj.material;
      if (mat instanceof THREE.Material) {
        mat.dispose();
      } else if (Array.isArray(mat)) {
        for (const m of mat as THREE.Material[]) m.dispose();
      }
    }
  });
}

/**
 * Adds an all-white vertex colour attribute.
 *
 * Three.js only applies `instanceColor` in the fragment stage when the
 * material has `vertexColors` enabled, and `vertexColors` in turn requires a
 * `color` attribute on the geometry - hence this helper.
 */
export function withVertexColors(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3).fill(1);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Unit box (1 x 1 x 1) with a cheap baked face shading in the vertex colours.
 *
 * The dynamic entities use unlit materials (the static scene owns the
 * lighting), so the shading lives in the geometry to keep the silhouettes
 * readable without any scene light.
 */
export function shadedBoxGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let s: number;
    if (y > 0.5) s = 1.0;
    else if (y < -0.5) s = 0.3;
    else if (z > 0.5) s = 0.86;
    else if (z < -0.5) s = 0.5;
    else if (x > 0.5) s = 0.74;
    else s = 0.42;
    colors[i * 3] = s;
    colors[i * 3 + 1] = s;
    colors[i * 3 + 2] = s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Soft radial sprite used for the head light pool on the road. */
let radialTexture: THREE.Texture | null = null;
export function getRadialTexture(): THREE.Texture | null {
  if (radialTexture) return radialTexture;
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.32, 'rgba(255,255,255,0.42)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  radialTexture = tex;
  return tex;
}

/**
 * Deterministic pseudo random number in [0,1) derived from an integer seed.
 * Used by the easter eggs so a given event always looks the same.
 */
export function hash01(seed: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  h = h ^ (h >>> 15);
  return (h >>> 0) / 4294967296;
}

/** Clamp helper (kept local to avoid a dependency on three's MathUtils). */
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
