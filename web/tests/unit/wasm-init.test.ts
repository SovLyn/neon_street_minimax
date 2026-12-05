/**
 * Unit tests for the wasm simulation core (`src/*.rs` compiled with
 * wasm-pack into `web/src/wasm/`).
 *
 * The module is instantiated straight from the `.wasm` bytes on disk through
 * `loadSimFromBytes`, so these tests need neither a browser nor a
 * fetch-capable loader - `loadSim` (which fetches) is never used here.
 *
 * Every assertion is written against a relation that `docs/CONTRACT.md`
 * guarantees, never against magic coordinates of the current generator.
 */
import { describe, expect, it } from 'vitest';

import {
  AXIS_X,
  AXIS_Z,
  RAIN_STRIDE,
  RIPPLE_STRIDE,
  SIGN_STATE_GLITCH,
  SIGN_STATE_STRIDE,
  WEATHER_CLEAR,
  WEATHER_RAIN,
  type Building,
} from '../../src/contract';
import { assertContract, loadSimFromBytes, type SimApi } from '../../src/wasm';

// `@types/node` is not a dependency of this package (the app only targets the
// browser), but these tests run inside Node and need `node:fs` to read the
// compiled `.wasm` file from disk.
// @ts-ignore
import { readFileSync } from 'node:fs';

/** The compiled core sits next to the wasm-pack glue in `web/src/wasm/`. */
const WASM_URL = new URL('../../src/wasm/neon_sim_bg.wasm', import.meta.url);

/** Local stand-in for `node:fs`'s `readFileSync` so no `any` leaks through. */
type ReadFileSync = (path: string | URL) => Uint8Array;

const readBytes = readFileSync as unknown as ReadFileSync;

/** Seed used by every test; the core must be deterministic for a given seed. */
const SEED = 20240917;

let cachedBytes: Uint8Array | null = null;

function wasmBytes(): Uint8Array {
  if (cachedBytes === null) {
    // Copy out of the Buffer pool so the bytes are plain, detached memory.
    cachedBytes = new Uint8Array(readBytes(WASM_URL));
  }
  return cachedBytes;
}

/**
 * A fresh simulation instance. The clock and the weather are pinned so that
 * nothing changes behind the test's back.
 */
function makeSim(seed: number = SEED): SimApi {
  const sim = loadSimFromBytes(wasmBytes(), seed);
  sim.setAutoCycle(false);
  sim.setAutoWeather(false);
  return sim;
}

// ---------------------------------------------------------------------------
// geometry helpers (used by the layout invariants)
// ---------------------------------------------------------------------------

/** World-space corners of a building footprint (local +Z is the facade). */
function footprint(b: Building): Array<[number, number]> {
  const c = Math.cos(b.rotY);
  const s = Math.sin(b.rotY);
  const hw = b.w / 2;
  const hd = b.d / 2;
  const corners: Array<[number, number]> = [];
  for (const lx of [-hw, hw]) {
    for (const lz of [-hd, hd]) {
      corners.push([b.x + lx * c + lz * s, b.z - lx * s + lz * c]);
    }
  }
  return corners;
}

/** The two in-plane axes of a building footprint (they are also its SAT axes). */
function footprintAxes(b: Building): Array<[number, number]> {
  const c = Math.cos(b.rotY);
  const s = Math.sin(b.rotY);
  return [
    [c, -s],
    [s, c],
  ];
}

/** Separating-axis test: do the two building footprints overlap? */
function footprintsOverlap(a: Building, b: Building): boolean {
  const pa = footprint(a);
  const pb = footprint(b);
  const eps = 1e-4;
  for (const [ax, az] of [...footprintAxes(a), ...footprintAxes(b)]) {
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const [x, z] of pa) {
      const p = x * ax + z * az;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    for (const [x, z] of pb) {
      const p = x * ax + z * az;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    // A gap on any axis means the two rectangles are disjoint.
    if (maxA <= minB + eps || maxB <= minA + eps) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------

describe('wasm simulation core', () => {
  it('initialises the wasm module and satisfies the wasm/TS contract', () => {
    // The wasm build and `web/src/contract.ts` must agree on every stride
    // and capacity limit.
    expect(() => assertContract()).not.toThrow();

    const sim = makeSim();
    expect(sim.seed).toBe(SEED);
    expect(sim.layout.seed).toBe(SEED);
    // The world answers immediately, without any stepping.
    expect(sim.snapshot().env.simTime).toBe(0);
    sim.dispose();
  });

  it('generates a layout that satisfies the CONTRACT.md section 4 invariants', () => {
    const sim = makeSim();
    const layout = sim.layout;

    // Lanes: the main street has four, the cross street two.
    const lanes = layout.road.lanes;
    expect(lanes.length).toBeGreaterThanOrEqual(6);
    for (const lane of lanes) {
      expect(lane.width).toBeGreaterThan(0);
      expect(lane.dir === 1 || lane.dir === -1).toBe(true);
      // Every lane has exactly one stop line before the intersection.
      const stops = layout.road.stopLines.filter((s) => s.laneId === lane.id);
      expect(stops.length).toBe(1);
    }
    // Every stop line points at a lane that exists.
    for (const stop of layout.road.stopLines) {
      expect(lanes.some((l) => l.id === stop.laneId)).toBe(true);
    }

    // Crosswalks: at least two across the main street, at least one across
    // the cross street.
    const crosswalks = layout.road.crosswalks;
    expect(crosswalks.filter((c) => c.axis === AXIS_Z).length).toBeGreaterThanOrEqual(2);
    expect(crosswalks.filter((c) => c.axis === AXIS_X).length).toBeGreaterThanOrEqual(1);

    // Traffic lights: two per axis.
    expect(layout.trafficLights.filter((t) => t.axis === AXIS_X).length).toBeGreaterThanOrEqual(2);
    expect(layout.trafficLights.filter((t) => t.axis === AXIS_Z).length).toBeGreaterThanOrEqual(2);

    // Buildings never overlap and always carry a window grid.
    for (let i = 0; i < layout.buildings.length; i++) {
      const a = layout.buildings[i];
      expect(a.windowCols).toBeGreaterThanOrEqual(1);
      expect(a.windowRows).toBeGreaterThanOrEqual(1);
      for (let j = i + 1; j < layout.buildings.length; j++) {
        expect(footprintsOverlap(a, layout.buildings[j])).toBe(false);
      }
    }

    // A sign is oriented exactly like the building it belongs to.
    const buildings = new Map<number, Building>(
      layout.buildings.map((b): [number, Building] => [b.id, b]),
    );
    for (const sign of layout.signs) {
      const owner = buildings.get(sign.buildingId);
      if (owner === undefined) {
        throw new Error(`sign ${sign.id} references unknown building ${sign.buildingId}`);
      }
      expect(sign.rotY).toBeCloseTo(owner.rotY, 6);
    }

    // The canal surface sits below street level.
    expect(layout.canal.waterY).toBeLessThan(0);
    expect(layout.canal.quayY).toBeGreaterThan(layout.canal.waterY);

    sim.dispose();
  });

  it('advances simulated time on step and survives dt = 0 and dt = 0.1', () => {
    const sim = makeSim();

    const t0 = sim.snapshot().env.simTime;
    expect(t0).toBe(0);

    // dt = 0 (photo mode pauses the clock) must be a no-op, not a panic.
    for (let i = 0; i < 5; i++) sim.step(0);
    const t1 = sim.snapshot().env.simTime;
    expect(t1).toBeCloseTo(t0, 6);

    // dt = 0.1 advances the clock by at most one clamped step.
    sim.step(0.1);
    const t2 = sim.snapshot().env.simTime;
    expect(t2).toBeGreaterThan(t1);
    expect(t2 - t1).toBeLessThanOrEqual(0.1 + 1e-4);

    // The wasm core clamps dt to [0, 0.1].
    sim.step(5);
    const t3 = sim.snapshot().env.simTime;
    expect(t3).toBeGreaterThan(t2);
    expect(t3 - t2).toBeLessThanOrEqual(0.1 + 1e-4);

    sim.dispose();
  });

  it('changes the environment when the time of day changes', () => {
    const sim = makeSim();

    sim.setTime(0);
    const midnight = sim.snapshot().env;
    sim.setTime(12);
    const noon = sim.snapshot().env;

    expect(midnight.timeOfDay).toBeCloseTo(0, 3);
    expect(noon.timeOfDay).toBeCloseTo(12, 3);

    // Noon is much brighter than midnight ...
    expect(noon.dayFactor).toBeGreaterThan(midnight.dayFactor);
    // ... and the neon is therefore dimmer at noon.
    expect(noon.neonLevel).toBeLessThan(midnight.neonLevel);

    sim.dispose();
  });

  it('turns the rain on when the weather is set to rain', () => {
    const sim = makeSim();
    expect(sim.weatherKind()).toBe(WEATHER_CLEAR);

    sim.setWeather(WEATHER_RAIN);
    expect(sim.weatherKind()).toBe(WEATHER_RAIN);

    // The weather state machine ramps the intensity up over a few seconds.
    for (let i = 0; i < 20; i++) sim.step(0.1);

    const snap = sim.snapshot();
    expect(snap.env.rain).toBeGreaterThan(0);
    expect(snap.rainCount).toBeGreaterThan(0);
    expect(snap.rain.length).toBe(snap.rainCount * RAIN_STRIDE);

    sim.dispose();
  });

  it('adds exactly one ripple when the canal surface is clicked', () => {
    const sim = makeSim();
    expect(sim.snapshot().rippleCount).toBe(0);

    // Click in the middle of the canal, straight from the layout.
    const canal = sim.layout.canal;
    const x = (canal.x0 + canal.x1) / 2;
    const z = (canal.z0 + canal.z1) / 2;
    sim.clickWater(x, z);

    const snap = sim.snapshot();
    expect(snap.rippleCount).toBe(1);
    expect(snap.ripples.length).toBe(snap.rippleCount * RIPPLE_STRIDE);
    expect(snap.ripples[0]).toBeCloseTo(x, 3);
    expect(snap.ripples[1]).toBeCloseTo(z, 3);

    sim.dispose();
  });

  it('makes a clicked sign glitch in the next snapshot', () => {
    const sim = makeSim();
    const signs = sim.layout.signs;
    expect(signs.length).toBeGreaterThan(0);

    // `clickSign` addresses the sign state array by sign id.
    const index = signs.findIndex((s) => s.id >= 0 && s.id < signs.length);
    expect(index).toBeGreaterThanOrEqual(0);
    const sign = signs[index];

    sim.clickSign(sign.id);
    sim.step(0.1);

    const snap = sim.snapshot();
    expect(snap.signCount).toBe(signs.length);
    expect(snap.signs.length).toBe(snap.signCount * SIGN_STATE_STRIDE);
    expect(snap.signs[sign.id * SIGN_STATE_STRIDE + SIGN_STATE_GLITCH]).toBeGreaterThan(0);

    sim.dispose();
  });

  it('regenerates a different layout for another seed and is deterministic', () => {
    const sim = makeSim();
    const original = JSON.stringify(sim.layout);

    // Another seed must produce a different block ...
    const other = sim.regenerate(SEED + 1);
    expect(other.seed).toBe(SEED + 1);
    expect(JSON.stringify(other)).not.toBe(original);

    // ... and the original seed must reproduce the original block byte for byte.
    const again = sim.regenerate(SEED);
    expect(JSON.stringify(again)).toBe(original);
    expect(sim.layout.seed).toBe(SEED);

    sim.dispose();
  });
});
