/**
 * Static world of the neon street block.
 *
 * Owns everything that never moves: the ground (roads, pavements, markings,
 * canal and bridge), the buildings with their windows, the neon signs, the
 * street lamps, the street furniture and the sky with its lights.
 *
 * The simulation owns the truth; this module only visualises the layout and
 * the per frame state that the app hands over in `FrameContext`.
 */
import * as THREE from 'three';
import type {
  FrameContext,
  Layout,
  Pickable,
  RebuildableSceneModule,
  Theme,
} from '../../contract';
import { createBuildings } from './buildings';
import { createGround } from './ground';
import { createLamps } from './lamps';
import { createProps } from './props';
import { createSigns } from './signs';
import { createSky } from './sky';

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
  group.name = 'static-world';
  host.scene.add(group);

  const ground = createGround();
  const buildings = createBuildings();
  const signs = createSigns();
  const lamps = createLamps();
  const props = createProps();
  const sky = createSky(host.scene);

  group.add(
    ground.group,
    buildings.group,
    signs.group,
    lamps.group,
    props.group,
    sky.group,
  );

  const parts = [ground, buildings, signs, lamps, props, sky];
  const pickables: Pickable[] = [];
  let theme: Theme | null = null;

  function rebuild(layout: Layout): void {
    host.layout = layout;
    for (const part of parts) part.rebuild(layout);
    pickables.length = 0;
    pickables.push(...signs.pickables, ...lamps.pickables);
    if (theme) for (const part of parts) part.applyTheme(theme);
  }

  function applyTheme(next: Theme): void {
    theme = next;
    for (const part of parts) part.applyTheme(next);
  }

  function update(ctx: FrameContext): void {
    // A theme change has to be visible immediately. Comparing the id as well
    // keeps a fresh Theme object with the same palette from re-running the
    // (vertex level) recolour every frame.
    const next = ctx.theme;
    if (next && next !== theme && (!theme || next.id !== theme.id)) applyTheme(next);
    for (const part of parts) part.update(ctx);
  }

  function dispose(): void {
    for (const part of parts) part.dispose();
    group.clear();
    host.scene.remove(group);
    pickables.length = 0;
  }

  rebuild(host.layout);

  const api: StaticWorld = {
    group,
    pickables,
    update,
    rebuild,
    setSignText: (id: number, text: string): void => {
      signs.setSignText(id, text);
    },
    dispose,
  };
  return api;
}

