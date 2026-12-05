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
}

declare global {
  interface Window {
    __NEON_DYNAMIC__?: { stats: () => DynamicStats };
  }
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.index;
  if (index) return index.count / 3;
  const pos = geometry.attributes.position;
  return pos ? pos.count / 3 : 0;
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
      cars: cars.group.children.length ? countInstances(cars.group) : 0,
      peds: countInstances(peds.group),
      rain: countInstances(weather.group),
    };
  };

  function countInstances(root: THREE.Object3D): number {
    let n = 0;
    root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) n += obj.count;
    });
    return n;
  }

  if (typeof window !== 'undefined') {
    window.__NEON_DYNAMIC__ = { stats };
  }

  return {
    group,
    pickables,
    update(ctx: FrameContext): void {
      cars.update(ctx);
      trails.update(ctx);
      peds.update(ctx);
      weather.update(ctx);
      signals.update(ctx);
      eggs.update(ctx);
    },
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
