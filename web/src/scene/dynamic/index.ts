/**
 * Dynamic entities: cars (+ head/tail light trails), pedestrians, rain/snow,
 * traffic-light heads and easter-egg actors (UFO, cat). Owned by the
 * dynamic-scene agent.
 *
 * This file is a stub: it implements the contract with empty geometry so the
 * app compiles and runs before the real implementation lands.
 */
import * as THREE from 'three';
import type {
  FrameContext,
  Layout,
  Pickable,
  RebuildableSceneModule,
} from '../../contract';

export interface DynamicSceneHost {
  scene: THREE.Scene;
  layout: Layout;
}

export type DynamicScene = RebuildableSceneModule;

export function createDynamicScene(host: DynamicSceneHost): DynamicScene {
  const group = new THREE.Group();
  group.name = 'dynamic-scene-stub';
  host.scene.add(group);
  const pickables: Pickable[] = [];
  return {
    group,
    pickables,
    update(_ctx: FrameContext): void {
      /* stub */
    },
    rebuild(layout: Layout): void {
      host.layout = layout;
    },
    dispose(): void {
      host.scene.remove(group);
    },
  };
}
