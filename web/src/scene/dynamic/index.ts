/**
 * Dynamic entities: cars (+ head/tail light trails), pedestrians, rain/snow,
 * traffic-light heads and easter-egg actors (UFO, cat, lightning).
 *
 * Everything is procedural and instanced; the module owns no per-frame
 * allocations and tolerates empty counts (`count === 0`) as well as `dt === 0`.
 */
import * as THREE from 'three';
import type {
  FrameContext,
  Layout,
  Pickable,
  RebuildableSceneModule,
  SimSnapshot,
} from '../../contract';
import { createCarSystem } from './cars';
import { createEggSystem } from './eggs';
import { createPedSystem } from './peds';
import { createSignalSystem } from './signals';
import { createTrailSystem } from './trails';
import { createWeatherSystem } from './weather';

export interface DynamicSceneHost {
  scene: THREE.Scene;
  layout: Layout;
}

export type DynamicScene = RebuildableSceneModule;

/** Runtime counters of the dynamic module (used by the QA screenshots). */
export interface DynamicStats {
  drawCalls: number;
  triangles: number;
  cars: number;
  peds: number;
  rain: number;
  trailQuads: number;
  actors: { kind: number; t: number; x: number; y: number; z: number }[];
}

declare global {
  interface Window {
    __NEON_DYNAMIC__?: {
      stats: () => DynamicStats;
      /** QA helper: force the cat / lightning actors to a visible x. */
      placeEggs: (x: number | null) => void;
      /** QA helper: run the update with an empty snapshot and `dt === 0`. */
      stress: () => string;
    };
  }
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.index;
  const tris = index ? index.count / 3 : (geometry.attributes.position?.count ?? 0) / 3;
  if (geometry instanceof THREE.InstancedBufferGeometry) return tris * geometry.instanceCount;
  return tris;
}

export function createDynamicScene(host: DynamicSceneHost): DynamicScene {
  const group = new THREE.Group();
  group.name = 'dynamic-scene';
  host.scene.add(group);

  const cars = createCarSystem();
  const trails = createTrailSystem();
  const peds = createPedSystem();
  const weather = createWeatherSystem();
  const signals = createSignalSystem();
  const eggs = createEggSystem();
  group.add(cars.group, trails.group, peds.group, weather.group, signals.group, eggs.group);
  signals.rebuild(host.layout);

  const pickables: Pickable[] = [];
  let lastCtx: FrameContext | null = null;

  const stats = (): DynamicStats => {
    let drawCalls = 0;
    let triangles = 0;
    group.traverse((obj) => {
      if (obj.visible === false) return;
      if (obj instanceof THREE.InstancedMesh) {
        if (obj.count <= 0) return;
        drawCalls += 1;
        triangles += obj.count * triangleCount(obj.geometry);
      } else if (obj instanceof THREE.Mesh) {
        drawCalls += 1;
        triangles += triangleCount(obj.geometry);
      } else if (obj instanceof THREE.Line || obj instanceof THREE.Points) {
        drawCalls += 1;
      }
    });
    return {
      drawCalls,
      triangles: Math.round(triangles),
      cars: countInstances(cars.group),
      peds: countInstances(peds.group),
      rain: weather.particleCount(),
      trailQuads: trails.quadCount(),
      actors: lastCtx ? eggs.describe(lastCtx.env.simTime) : [],
    };
  };

  function countInstances(root: THREE.Object3D): number {
    let n = 0;
    root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) n += obj.count;
    });
    return n;
  }

  function updateAll(ctx: FrameContext): void {
    lastCtx = ctx;
    cars.update(ctx);
    trails.update(ctx);
    peds.update(ctx);
    weather.update(ctx);
    signals.update(ctx);
    eggs.update(ctx);
  }

  function emptySnapshot(env: FrameContext['env']): SimSnapshot {
    return {
      cars: new Float32Array(0),
      carCount: 0,
      peds: new Float32Array(0),
      pedCount: 0,
      rain: new Float32Array(0),
      rainCount: 0,
      ripples: new Float32Array(0),
      rippleCount: 0,
      signs: new Float32Array(0),
      signCount: 0,
      lamps: new Float32Array(0),
      lampCount: 0,
      signals: new Float32Array(0),
      signalCount: 0,
      events: new Float32Array(0),
      eventCount: 0,
      env,
    };
  }

  /** QA: the module must survive `count === 0` and `dt === 0`. */
  function stress(): string {
    if (!lastCtx) return 'no-context';
    const ctx: FrameContext = { ...lastCtx, dt: 0, sim: emptySnapshot(lastCtx.env) };
    for (let i = 0; i < 30; i++) updateAll(ctx);
    return `ok drawCalls=${stats().drawCalls}`;
  }

  if (typeof window !== 'undefined') {
    window.__NEON_DYNAMIC__ = {
      stats,
      placeEggs: (x: number | null) => eggs.setOverrideX(x),
      stress,
    };
  }

  return {
    group,
    pickables,
    update: updateAll,
    rebuild(layout: Layout): void {
      host.layout = layout;
      signals.rebuild(layout);
      trails.reset();
    },
    dispose(): void {
      host.scene.remove(group);
      cars.dispose();
      trails.dispose();
      peds.dispose();
      weather.dispose();
      signals.dispose();
      eggs.dispose();
    },
  };
}
