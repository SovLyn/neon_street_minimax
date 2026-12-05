/**
 * Ground plane of the block: carriageways, pavements, lane markings,
 * crosswalks, stop lines, the canal quay walls and the bridge.
 *
 * Everything static is merged into four draw calls (solid / road / pavement /
 * markings) and recoloured from the theme without rebuilding geometry.
 */
import * as THREE from 'three';
import { AXIS_X, AXIS_Z, type FrameContext, type Layout, type Theme } from '../../contract';
import {
  MeshBuilder,
  boxAt,
  clearGroup,
  groundAt,
  quadAt,
  type WorldPart,
} from './util';

/** Roles of the "solid" batch. */
const ROLE_BASE = 0;
const ROLE_WALL = 1;
const ROLE_BRIDGE = 2;
const ROLE_BED = 3;

const DASH_LENGTH = 3.2;
const DASH_GAP = 3.2;
const STRIPE_WIDTH = 0.55;
const STRIPE_GAP = 0.5;
const STOP_LINE_WIDTH = 0.45;

/** How far the world extends beyond the layout bounds. */
const OUTER = 340;

export interface GroundPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createGround(): GroundPart {
  const group = new THREE.Group();
  group.name = 'static-world-ground';

  const solidBuilder = new MeshBuilder();
  const roadBuilder = new MeshBuilder();
  const walkBuilder = new MeshBuilder();
  const markBuilder = new MeshBuilder();

  const solidMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.02,
  });
  const roadMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.05,
  });
  const walkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
  });
  const markMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.65,
    metalness: 0.0,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.02,
  });

  let solidMesh: THREE.Mesh | null = null;
  let roadMesh: THREE.Mesh | null = null;
  let walkMesh: THREE.Mesh | null = null;
  let markMesh: THREE.Mesh | null = null;
  let theme: Theme | null = null;
  let layout: Layout | null = null;

  function rebuild(next: Layout): void {
    layout = next;
    clearGroup(group);
    solidBuilder.geometries.length = 0;
    solidBuilder.tints.length = 0;
    solidBuilder.shades.length = 0;
    roadBuilder.geometries.length = 0;
    roadBuilder.tints.length = 0;
    roadBuilder.shades.length = 0;
    walkBuilder.geometries.length = 0;
    walkBuilder.tints.length = 0;
    walkBuilder.shades.length = 0;
    markBuilder.geometries.length = 0;
    markBuilder.tints.length = 0;
    markBuilder.shades.length = 0;

    buildGround(next, solidBuilder);
    buildRoads(next, roadBuilder);
    buildPavements(next, walkBuilder);
    buildMarkings(next, markBuilder);

    const solidGeo = solidBuilder.build();
    const roadGeo = roadBuilder.build();
    const walkGeo = walkBuilder.build();
    const markGeo = markBuilder.build();

    if (solidGeo) {
      solidMesh = new THREE.Mesh(solidGeo, solidMat);
      solidMesh.name = 'ground-solid';
      group.add(solidMesh);
    }
    if (roadGeo) {
      roadMesh = new THREE.Mesh(roadGeo, roadMat);
      roadMesh.name = 'ground-road';
      group.add(roadMesh);
    }
    if (walkGeo) {
      walkMesh = new THREE.Mesh(walkGeo, walkMat);
      walkMesh.name = 'ground-walk';
      group.add(walkMesh);
    }
    if (markGeo) {
      markMesh = new THREE.Mesh(markGeo, markMat);
      markMesh.name = 'ground-marks';
      markMesh.renderOrder = 1;
      group.add(markMesh);
    }
    if (theme) applyTheme(theme);
  }

  function applyTheme(next: Theme): void {
    theme = next;
    const road = new THREE.Color(next.road);
    const walk = new THREE.Color(next.sidewalk);
    const base = new THREE.Color(next.sidewalk).multiplyScalar(0.3);
    const wall = new THREE.Color(next.sidewalk).multiplyScalar(0.55);
    const bridge = new THREE.Color(next.sidewalk).multiplyScalar(0.72);
    const bed = new THREE.Color(next.water).multiplyScalar(0.6);
    const paint = new THREE.Color(0xe6e8f0);

    if (solidMesh) {
      solidBuilder.applyShaded(solidMesh.geometry, (tint, shade, out) => {
        const baseCol =
          tint === ROLE_WALL ? wall : tint === ROLE_BRIDGE ? bridge : tint === ROLE_BED ? bed : base;
        out.copy(baseCol).multiplyScalar(shade);
      });
    }
    if (roadMesh) {
      roadBuilder.applyShaded(roadMesh.geometry, (_tint, shade, out) => {
        out.copy(road).multiplyScalar(shade);
      });
    }
    if (walkMesh) {
      walkBuilder.applyShaded(walkMesh.geometry, (_tint, shade, out) => {
        out.copy(walk).multiplyScalar(shade);
      });
    }
    if (markMesh) {
      markBuilder.applyShaded(markMesh.geometry, (_tint, shade, out) => {
        out.copy(paint).multiplyScalar(shade);
      });
    }
  }

  function update(ctx: FrameContext): void {
    // Wet asphalt gets a little glossier.
    const wet = ctx.env.wetness;
    roadMat.roughness = 0.85 - 0.55 * wet;
    roadMat.metalness = 0.05 + 0.25 * wet;
    walkMat.roughness = 0.9 - 0.3 * wet;
    // Paint keeps a faint glow so the crossing stays readable at night.
    markMat.emissiveIntensity = 0.02 + 0.12 * (1 - ctx.env.dayFactor);
  }

  function dispose(): void {
    clearGroup(group);
    solidMat.dispose();
    roadMat.dispose();
    walkMat.dispose();
    markMat.dispose();
  }

  return { group, rebuild, applyTheme, update, dispose };
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

/** Far / near ground slabs, quay walls, canal bed and the bridge. */
function buildGround(layout: Layout, out: MeshBuilder): void {
  const canal = layout.canal;
  const x0 = Math.min(layout.bounds.minX, canal.x0) - OUTER;
  const x1 = Math.max(layout.bounds.maxX, canal.x1) + OUTER;
  const zFar = layout.bounds.minZ - OUTER;
  const zNear = layout.bounds.maxZ + OUTER;

  // Far slab (everything behind the canal) and near slab (the camera bank).
  out.add(boxAt(x1 - x0, 1.2, canal.z0 - zFar, (x0 + x1) / 2, -0.6, (zFar + canal.z0) / 2), ROLE_BASE, 1);
  out.add(boxAt(x1 - x0, 1.2, zNear - canal.z1, (x0 + x1) / 2, -0.6, (canal.z1 + zNear) / 2), ROLE_BASE, 1);
  // Side slabs beside the canal.
  out.add(boxAt(canal.x0 - x0, 1.2, canal.z1 - canal.z0, (x0 + canal.x0) / 2, -0.6, (canal.z0 + canal.z1) / 2), ROLE_BASE, 1);
  out.add(boxAt(x1 - canal.x1, 1.2, canal.z1 - canal.z0, (canal.x1 + x1) / 2, -0.6, (canal.z0 + canal.z1) / 2), ROLE_BASE, 1);
  // Canal bed so the water never shows a hole.
  out.add(
    boxAt(canal.x1 - canal.x0, 0.4, canal.z1 - canal.z0, (canal.x0 + canal.x1) / 2, canal.waterY - 0.9, (canal.z0 + canal.z1) / 2),
    ROLE_BED,
    1,
  );

  // Quay walls: far wall faces +Z, near wall faces -Z.
  out.add(
    quadAt(canal.x1 - canal.x0, Math.abs(canal.waterY) + 0.4, (canal.x0 + canal.x1) / 2, (canal.waterY - 0.4) / 2, canal.z0),
    ROLE_WALL,
    1,
  );
  out.add(
    quadAt(canal.x1 - canal.x0, Math.abs(canal.waterY) + 0.4, (canal.x0 + canal.x1) / 2, (canal.waterY - 0.4) / 2, canal.z1, Math.PI),
    ROLE_WALL,
    1,
  );

  // Bridge decks (usually one).
  for (const bridge of layout.bridges) {
    const w = bridge.x1 - bridge.x0;
    const d = bridge.z1 - bridge.z0;
    const cx = (bridge.x0 + bridge.x1) / 2;
    const cz = (bridge.z0 + bridge.z1) / 2;
    out.add(boxAt(w, 0.4, d, cx, bridge.deckY - 0.2, cz), ROLE_BRIDGE, 1);
    // Parapets on both sides.
    out.add(boxAt(0.28, 0.95, d, bridge.x0 + 0.14, bridge.deckY + 0.475, cz), ROLE_BRIDGE, 1.12);
    out.add(boxAt(0.28, 0.95, d, bridge.x1 - 0.14, bridge.deckY + 0.475, cz), ROLE_BRIDGE, 1.12);
    // Piers down to the canal bed.
    out.add(boxAt(1.6, 3.2, 1.6, cx, bridge.deckY - 1.8, bridge.z0 + 2.5), ROLE_BRIDGE, 0.8);
    out.add(boxAt(1.6, 3.2, 1.6, cx, bridge.deckY - 1.8, bridge.z1 - 2.5), ROLE_BRIDGE, 0.8);
  }
}

/** Carriageway surfaces. */
function buildRoads(layout: Layout, out: MeshBuilder): void {
  const main = layout.road.main;
  const cross = layout.road.cross;
  out.add(groundAt(main.x1 - main.x0, main.z1 - main.z0, (main.x0 + main.x1) / 2, 0.02, (main.z0 + main.z1) / 2), 0, 1);
  // The cross street is split around the main carriageway to avoid
  // coplanar geometry.
  out.add(groundAt(cross.x1 - cross.x0, main.z0 - cross.z0, (cross.x0 + cross.x1) / 2, 0.02, (cross.z0 + main.z0) / 2), 0, 1);
  out.add(groundAt(cross.x1 - cross.x0, cross.z1 - main.z1, (cross.x0 + cross.x1) / 2, 0.02, (main.z1 + cross.z1) / 2), 0, 1);
}

/** Pavements (raised kerbs) and the near-bank promenade. */
function buildPavements(layout: Layout, out: MeshBuilder): void {
  for (const rect of layout.sidewalks) {
    out.add(
      boxAt(rect.x1 - rect.x0, 0.16, rect.z1 - rect.z0, (rect.x0 + rect.x1) / 2, 0.08, (rect.z0 + rect.z1) / 2),
      0,
      1,
    );
  }
  // Promenade on the near bank (the camera side), split around the cross
  // street so the road stays clear.
  const cross = layout.road.cross;
  const canal = layout.canal;
  const z0 = canal.z1;
  const z1 = layout.bounds.maxZ;
  const depth = Math.max(0, z1 - z0);
  if (depth > 0) {
    const left = cross.x0 - layout.bounds.minX;
    const right = layout.bounds.maxX - cross.x1;
    if (left > 0) {
      out.add(
        boxAt(left, 0.14, depth, layout.bounds.minX + left / 2, 0.07, (z0 + z1) / 2),
        0,
        0.92,
      );
    }
    if (right > 0) {
      out.add(
        boxAt(right, 0.14, depth, cross.x1 + right / 2, 0.07, (z0 + z1) / 2),
        0,
        0.92,
      );
    }
  }
}

/** Lane dashes, centre lines, zebra crossings and stop lines. */
function buildMarkings(layout: Layout, out: MeshBuilder): void {
  const road = layout.road;
  const y = 0.045;

  const skip: { x0: number; x1: number; z0: number; z1: number }[] = [];
  for (const cw of road.crosswalks) skip.push(cw);
  skip.push(road.intersection);

  // Lane centres per axis.
  const xLanes: number[] = [];
  const zLanes: number[] = [];
  let xStart = 0;
  let xEnd = 0;
  let zStart = 0;
  let zEnd = 0;
  for (const lane of road.lanes) {
    if (lane.axis === AXIS_X) {
      xLanes.push(lane.coord);
      xStart = Math.min(xStart, lane.start);
      xEnd = Math.max(xEnd, lane.end);
    } else {
      zLanes.push(lane.coord);
      zStart = Math.min(zStart, lane.start);
      zEnd = Math.max(zEnd, lane.end);
    }
  }

  // Main street: dividers between neighbouring lanes.
  const sortedX = [...new Set(xLanes)].sort((a, b) => a - b);
  for (let i = 0; i < sortedX.length - 1; i++) {
    const mid = (sortedX[i] + sortedX[i + 1]) / 2;
    if (Math.abs(mid) < 0.01) {
      // Solid double centre line.
      out.add(groundAt(xEnd - xStart, 0.16, (xStart + xEnd) / 2, y, mid - 0.2), 0, 0.95);
      out.add(groundAt(xEnd - xStart, 0.16, (xStart + xEnd) / 2, y, mid + 0.2), 0, 0.95);
    } else {
      dashLine(out, AXIS_X, mid, xStart, xEnd, 0.14, skip, y);
    }
  }

  // Cross street: a single centre line, broken around the junction.
  const sortedZ = [...new Set(zLanes)].sort((a, b) => a - b);
  for (let i = 0; i < sortedZ.length - 1; i++) {
    const mid = (sortedZ[i] + sortedZ[i + 1]) / 2;
    const main = road.main;
    out.add(groundAt(0.16, main.z0 - zStart, mid, y, (zStart + main.z0) / 2), 0, 0.95);
    out.add(groundAt(0.16, zEnd - main.z1, mid, y, (main.z1 + zEnd) / 2), 0, 0.95);
  }

  // Zebra crossings: the stripes run along the road and repeat across it.
  for (const cw of road.crosswalks) {
    if (cw.axis === AXIS_Z) {
      for (let z = cw.z0 + 0.25; z + STRIPE_WIDTH <= cw.z1 - 0.1; z += STRIPE_WIDTH + STRIPE_GAP) {
        out.add(groundAt(cw.x1 - cw.x0, STRIPE_WIDTH, (cw.x0 + cw.x1) / 2, y, z + STRIPE_WIDTH / 2), 0, 1);
      }
    } else {
      for (let x = cw.x0 + 0.25; x + STRIPE_WIDTH <= cw.x1 - 0.1; x += STRIPE_WIDTH + STRIPE_GAP) {
        out.add(groundAt(STRIPE_WIDTH, cw.z1 - cw.z0, x + STRIPE_WIDTH / 2, y, (cw.z0 + cw.z1) / 2), 0, 1);
      }
    }
  }

  // Stop lines.
  for (const line of road.stopLines) {
    if (line.axis === AXIS_X) {
      out.add(groundAt(STOP_LINE_WIDTH, line.width, line.pos, y, line.coord), 0, 1);
    } else {
      out.add(groundAt(line.width, STOP_LINE_WIDTH, line.coord, y, line.pos), 0, 1);
    }
  }
}

/** A dashed line along one axis, skipping crossings and the junction. */
function dashLine(
  out: MeshBuilder,
  axis: number,
  pos: number,
  from: number,
  to: number,
  width: number,
  skip: { x0: number; x1: number; z0: number; z1: number }[],
  y: number,
): void {
  const step = DASH_LENGTH + DASH_GAP;
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  for (let s = start; s < end; s += step) {
    const e = Math.min(s + DASH_LENGTH, end);
    const mid = (s + e) / 2;
    const len = e - s;
    let blocked = false;
    for (const rect of skip) {
      if (axis === AXIS_X) {
        if (mid > rect.x0 - 1 && mid < rect.x1 + 1) blocked = true;
      } else if (mid > rect.z0 - 1 && mid < rect.z1 + 1) blocked = true;
    }
    if (blocked) continue;
    if (axis === AXIS_X) out.add(groundAt(len, width, mid, y, pos), 0, 1);
    else out.add(groundAt(width, len, pos, y, mid), 0, 1);
  }
}
