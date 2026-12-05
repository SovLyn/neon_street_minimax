/**
 * Shared helpers for the static world module.
 *
 * Everything here is procedural: no external assets, no textures loaded from
 * disk. The helpers keep the geometry pipeline uniform (non-indexed, with
 * position / normal / uv / color) so that many small parts can be merged
 * into a handful of draw calls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FrameContext, Layout, Theme } from '../../contract';

/**
 * A slice of the static world: one group with its own rebuild / theme /
 * per-frame logic.
 */
export interface WorldPart {
  readonly group: THREE.Group;
  /** Rebuild all geometry for a new layout. */
  rebuild(layout: Layout): void;
  /** Re-colour the part for a new theme (called instantly on a theme change). */
  applyTheme(theme: Theme): void;
  /** Per-frame update (must not allocate). */
  update(ctx: FrameContext): void;
  /** Release GPU resources. */
  dispose(): void;
}

/** xorshift32 - small, fast and deterministic (no global state). */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.state = x;
    return x / 4294967296;
  }

  /** Uniform float in [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Uniform integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

/** Smooth 0..1 ramp. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Mix two colours (linear space) into `out`. */
export function mixColor(a: THREE.Color, b: THREE.Color, t: number, out: THREE.Color): THREE.Color {
  out.setRGB(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t));
  return out;
}

/** A colour scaled in place. */
export function scaleColor(c: THREE.Color, k: number): THREE.Color {
  c.multiplyScalar(k);
  return c;
}

/**
 * Accumulates geometry parts that share one material.
 *
 * Every part is stored non-indexed with a `color` attribute so the whole
 * batch can be merged into a single buffer. `tint` / `shade` are kept per
 * vertex so a theme change can recolour the batch without rebuilding it.
 */
export class MeshBuilder {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly tints: number[] = [];
  readonly shades: number[] = [];

  /**
   * @param geometry  source geometry (consumed - do not reuse afterwards)
   * @param tint      palette index of the theme building colours
   * @param shade     brightness multiplier applied to the palette colour
   */
  add(geometry: THREE.BufferGeometry, tint: number, shade: number): void {
    const g = prepare(geometry, 1, 1, 1);
    const count = g.attributes.position.count;
    for (let i = 0; i < count; i++) {
      this.tints.push(tint);
      this.shades.push(shade);
    }
    this.geometries.push(g);
  }

  /** Merge everything into one geometry (or `null` when empty). */
  build(): THREE.BufferGeometry | null {
    if (this.geometries.length === 0) return null;
    const merged = mergeGeometries(this.geometries, false);
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
    if (!merged) return null;
    merged.computeBoundingSphere();
    return merged;
  }

  /** Recolour the merged batch from a theme palette. */
  applyPalette(geometry: THREE.BufferGeometry, palette: readonly THREE.Color[]): void {
    this.applyShaded(geometry, (tint, shade, out) => {
      const base = palette[tint % palette.length] ?? palette[0];
      out.copy(base).multiplyScalar(shade);
    });
  }

  /** Recolour the merged batch with an arbitrary per-vertex rule. */
  applyShaded(
    geometry: THREE.BufferGeometry,
    fn: (tint: number, shade: number, out: THREE.Color) => void,
  ): void {
    const attr = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!attr) return;
    const arr = attr.array as Float32Array;
    const tmp = new THREE.Color();
    for (let i = 0; i < attr.count; i++) {
      fn(this.tints[i], this.shades[i], tmp);
      arr[i * 3] = tmp.r;
      arr[i * 3 + 1] = tmp.g;
      arr[i * 3 + 2] = tmp.b;
    }
    attr.needsUpdate = true;
  }
}

/**
 * Normalise a geometry so it can be merged:
 * non-indexed, with position / normal / uv / color attributes.
 */
export function prepare(
  geometry: THREE.BufferGeometry,
  r: number,
  g: number,
  b: number,
): THREE.BufferGeometry {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const count = geo.attributes.position.count;
  if (!geo.getAttribute('uv')) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!geo.getAttribute('color')) {
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  return geo;
}

/** A box placed at (x, y, z) with an optional Y rotation and scale. */
export function boxAt(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return geo;
}

/** A vertical quad in the XY plane, facing +Z, centred on (x, y, z). */
export function quadAt(
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  return geo;
}

/** A horizontal quad in the XZ plane, facing +Y. */
export function groundAt(
  w: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return geo;
}

/** A cylinder standing on the Y axis, centred on (x, y, z). */
export function cylinderAt(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  x: number,
  y: number,
  z: number,
  segments = 8,
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, false);
  geo.translate(x, y, z);
  return geo;
}

/** Recursively dispose geometries, materials and their textures. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = (obj as THREE.Mesh).material;
    if (!material) return;
    const list = Array.isArray(material) ? material : [material];
    for (const m of list) {
      for (const value of Object.values(m as unknown as Record<string, unknown>)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      m.dispose();
    }
  });
}

/** Remove every child of a group and dispose its resources. */
export function clearGroup(group: THREE.Group): void {
  for (const child of [...group.children]) {
    group.remove(child);
    disposeTree(child);
  }
}

/** A soft radial sprite used for glows and light pools. */
export function radialTexture(size = 128, falloff = 2.2): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = Math.pow(1 - t, falloff);
      g.addColorStop(t, `rgba(255,255,255,${a.toFixed(4)})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
