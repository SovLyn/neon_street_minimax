/**
 * Static world: buildings, neon signs, street, sidewalks, canal walls, lamps,
 * props and sky. Owned by the static-scene agent.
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

export interface StaticWorldHost {
  scene: THREE.Scene;
  layout: Layout;
}

export interface StaticWorld extends RebuildableSceneModule {
  /** Replace the neon text of one sign (custom sign text input). */
  setSignText(id: number, text: string): void;
}

export function createStaticWorld(host: StaticWorldHost): StaticWorld {
  const group = new THREE.Group();
  group.name = 'static-world-stub';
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
    setSignText(_id: number, _text: string): void {
      /* stub */
    },
    dispose(): void {
      host.scene.remove(group);
    },
  };
}
