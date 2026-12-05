/**
 * Light trails ("车灯与尾灯拖尾").
 *
 * Every car keeps a short history of its head and tail light positions. The
 * histories are drawn as fading additive ribbons into a single pre-allocated
 * geometry that is rewritten in place (no allocation, one draw call).
 */
import * as THREE from 'three';
import {
  CAR_HEADING,
  CAR_LENGTH,
  CAR_STRIDE,
  CAR_X,
  CAR_Z,
  MAX_CARS,
  type FrameContext,
} from '../../contract';

/** Number of samples kept per light. */
const SAMPLES = 32;
/** Quads per ribbon (one per history segment). */
const SEGMENTS = SAMPLES - 1;
const MAX_RIBBONS = MAX_CARS * 2;
const MAX_QUADS = MAX_RIBBONS * SEGMENTS;
/** Cars further away than this do not get a trail. */
const MAX_DIST = 120;
/** A jump longer than this means the car spawned / despawned. */
const RESET_DIST = 12;
/** Seconds until a trail sample has faded away completely. */
const FADE_TAU = 0.55;
/** Seconds of history that are drawn (keeps the ribbon length time based). */
const TRAIL_LIFE = 1.05;
const HEAD_COLOR = [1.0, 0.94, 0.76] as const;
const TAIL_COLOR = [1.0, 0.13, 0.07] as const;

export interface TrailSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  /** Forget every history (used when the layout is rebuilt). */
  reset(): void;
  /** Number of ribbon quads drawn in the last frame (debug). */
  quadCount(): number;
  dispose(): void;
}

export function createTrailSystem(): TrailSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-trails';

  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(MAX_QUADS * 4 * 3);
  const colors = new Float32Array(MAX_QUADS * 4 * 4);
  const indices = new Uint32Array(MAX_QUADS * 6);
  for (let q = 0; q < MAX_QUADS; q++) {
    const v = q * 4;
    const i = q * 6;
    indices[i] = v;
    indices[i + 1] = v + 1;
    indices[i + 2] = v + 2;
    indices[i + 3] = v + 2;
    indices[i + 4] = v + 1;
    indices[i + 5] = v + 3;
  }
  const positionAttr = new THREE.BufferAttribute(positions, 3);
  const colorAttr = new THREE.BufferAttribute(colors, 4);
  positionAttr.setUsage(THREE.DynamicDrawUsage);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('color', colorAttr);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  group.add(mesh);

  // --- per slot history ----------------------------------------------------
  const headX = new Float32Array(MAX_CARS * SAMPLES);
  const headZ = new Float32Array(MAX_CARS * SAMPLES);
  const tailX = new Float32Array(MAX_CARS * SAMPLES);
  const tailZ = new Float32Array(MAX_CARS * SAMPLES);
  const sampleTime = new Float32Array(MAX_CARS * SAMPLES);
  const slotX = new Float32Array(MAX_CARS);
  const slotZ = new Float32Array(MAX_CARS);
  const slotCount = new Int32Array(MAX_CARS);
  const slotWrite = new Int32Array(MAX_CARS);
  const slotTaken = new Uint8Array(MAX_CARS);
  const slotActive = new Uint8Array(MAX_CARS);
  let quads = 0;
  const slotWasActive = new Uint8Array(MAX_CARS);
  let everUsed = 0;

  function reset(): void {
    slotCount.fill(0);
    slotWrite.fill(0);
    slotActive.fill(0);
    everUsed = 0;
    geometry.setDrawRange(0, 0);
  }

  function update(ctx: FrameContext): void {
    const cars = ctx.sim.cars;
    const count = Math.min(ctx.sim.carCount, MAX_CARS);
    const camX = ctx.camera.position.x;
    const camZ = ctx.camera.position.z;
    const now = ctx.time;
    const intensity = 0.3 + 0.7 * ctx.env.neonLevel;

    slotActive.fill(0);

    // --- match cars to history slots --------------------------------------
    for (let i = 0; i < count; i++) {
      const o = i * CAR_STRIDE;
      const x = cars[o + CAR_X];
      const z = cars[o + CAR_Z];
      const heading = cars[o + CAR_HEADING];
      const length = Math.max(1, cars[o + CAR_LENGTH]);
      const half = length * 0.5;
      const ch = Math.cos(heading);
      const sh = Math.sin(heading);

      let best = -1;
      let bestDist = Infinity;
      for (let s = 0; s < everUsed; s++) {
        if (slotTaken[s] === 1) continue;
        const dx = slotX[s] - x;
        const dz = slotZ[s] - z;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          best = s;
        }
      }
      if (best < 0) {
        if (everUsed >= MAX_CARS) continue;
        best = everUsed++;
        slotCount[best] = 0;
        slotWrite[best] = 0;
      }
      slotTaken[best] = 1;
      slotActive[best] = 1;

      const moved = Math.sqrt(bestDist);
      slotX[best] = x;
      slotZ[best] = z;
      if (moved > RESET_DIST) {
        // Spawned, despawned or teleported: start a fresh ribbon.
        slotCount[best] = 0;
        slotWrite[best] = 0;
      }

      const hx = x + ch * half;
      const hz = z + sh * half;
      const tx = x - ch * half;
      const tz = z - sh * half;

      const base = best * SAMPLES;
      const w = slotWrite[best];
      const prev = (w - 1 + SAMPLES) % SAMPLES;
      const n = slotCount[best];
      const hasPrev = n > 0;
      const movedEnough =
        !hasPrev ||
        Math.abs(headX[base + prev] - hx) > 0.004 ||
        Math.abs(headZ[base + prev] - hz) > 0.004;
      if (movedEnough) {
        headX[base + w] = hx;
        headZ[base + w] = hz;
        tailX[base + w] = tx;
        tailZ[base + w] = tz;
        sampleTime[base + w] = now;
        slotWrite[best] = (w + 1) % SAMPLES;
        slotCount[best] = Math.min(SAMPLES, n + 1);
      }
    }

    // --- build the ribbons --------------------------------------------------
    let quad = 0;
    for (let s = 0; s < everUsed; s++) {
      if (slotActive[s] === 0) {
        // The car vanished: drop its history so a later car starts clean.
        if (slotWasActive[s] === 1) slotCount[s] = 0;
        slotWasActive[s] = 0;
        continue;
      }
      slotWasActive[s] = 1;
      const dx = slotX[s] - camX;
      const dz = slotZ[s] - camZ;
      if (dx * dx + dz * dz > MAX_DIST * MAX_DIST) continue;
      const n = slotCount[s];
      if (n < 2) continue;
      const base = s * SAMPLES;
      const w = slotWrite[s];
      for (let ribbon = 0; ribbon < 2; ribbon++) {
        const srcX = ribbon === 0 ? headX : tailX;
        const srcZ = ribbon === 0 ? headZ : tailZ;
        const rgb = ribbon === 0 ? HEAD_COLOR : TAIL_COLOR;
        const halfWidth = ribbon === 0 ? 0.4 : 0.3;
        // Walk from the newest sample backwards.
        for (let k = 0; k < n - 1; k++) {
          const idxNew = (w - 1 - k + SAMPLES * 2) % SAMPLES;
          const idxOld = (w - 2 - k + SAMPLES * 2) % SAMPLES;
          const ageNew = now - sampleTime[base + idxNew];
          const ageOld = now - sampleTime[base + idxOld];
          if (ageNew > TRAIL_LIFE) break;
          const aNew = Math.exp(-ageNew / FADE_TAU) * intensity;
          const aOld = Math.exp(-ageOld / FADE_TAU) * intensity;
          if (aNew < 0.012 && aOld < 0.012) break;
          const ax = srcX[base + idxNew];
          const az = srcZ[base + idxNew];
          const bx = srcX[base + idxOld];
          const bz = srcZ[base + idxOld];
          let ex = ax - bx;
          let ez = az - bz;
          const len = Math.hypot(ex, ez);
          if (len < 0.01) continue;
          ex /= len;
          ez /= len;
          const px = -ez * halfWidth;
          const pz = ex * halfWidth;
          const vo = quad * 4;
          const p = vo * 3;
          const c = vo * 4;
          positions[p] = ax + px;
          positions[p + 1] = 0.035;
          positions[p + 2] = az + pz;
          positions[p + 3] = ax - px;
          positions[p + 4] = 0.035;
          positions[p + 5] = az - pz;
          positions[p + 6] = bx + px;
          positions[p + 7] = 0.035;
          positions[p + 8] = bz + pz;
          positions[p + 9] = bx - px;
          positions[p + 10] = 0.035;
          positions[p + 11] = bz - pz;
          for (let v = 0; v < 4; v++) {
            const alpha = v < 2 ? aNew : aOld;
            const cc = c + v * 4;
            colors[cc] = rgb[0];
            colors[cc + 1] = rgb[1];
            colors[cc + 2] = rgb[2];
            colors[cc + 3] = alpha;
          }
          quad++;
          if (quad >= MAX_QUADS) break;
        }
        if (quad >= MAX_QUADS) break;
      }
      if (quad >= MAX_QUADS) break;
    }

    geometry.setDrawRange(0, quad * 6);
    quads = quad;
    positionAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    slotTaken.fill(0);
  }

  function dispose(): void {
    geometry.dispose();
    material.dispose();
  }

  return { group, update, reset, quadCount: () => quads, dispose };
}
