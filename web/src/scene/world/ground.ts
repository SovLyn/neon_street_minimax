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
  hash01,
  quadAt,
  type WorldPart,
} from './util';

/** Roles of the "solid" batch (stored as the `tint` of the mesh builder). */
const ROLE_BASE = 0;
const ROLE_WALL = 1;
const ROLE_BRIDGE = 2;
const ROLE_BED = 3;
const ROLE_COPING = 4;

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

  function rebuild(next: Layout): void {
    clearGroup(group);
    solidMesh = null;
    roadMesh = null;
    walkMesh = null;
    markMesh = null;
    solidBuilder.reset();
    roadBuilder.reset();
    walkBuilder.reset();
    markBuilder.reset();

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
    // A small additive lift keeps the asphalt readable in daylight instead of
    // collapsing into a black hole (the bundled theme road is nearly black).
    const road = new THREE.Color(next.road);
    road.r += 0.016;
    road.g += 0.018;
    road.b += 0.022;
    const walk = new THREE.Color(next.sidewalk);
    walk.r += 0.03;
    walk.g += 0.032;
    walk.b += 0.036;
    const base = new THREE.Color(next.sidewalk).multiplyScalar(0.3);
    const wall = new THREE.Color(next.sidewalk).multiplyScalar(0.5);
    const bridge = new THREE.Color(next.sidewalk).multiplyScalar(0.72);
    const coping = new THREE.Color(next.sidewalk).multiplyScalar(0.95);
    const bed = new THREE.Color(next.water).multiplyScalar(0.55);
    const paint = new THREE.Color(0xd8dbe6);

    if (solidMesh) {
      solidBuilder.applyShaded(solidMesh.geometry, (tint, shade, out) => {
        const baseCol =
          tint === ROLE_WALL
            ? wall
            : tint === ROLE_BRIDGE
              ? bridge
              : tint === ROLE_BED
                ? bed
                : tint === ROLE_COPING
                  ? coping
                  : base;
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
    // Wet asphalt gets a little glossier and the paint a little brighter.
    const wet = ctx.env.wetness;
    roadMat.roughness = 0.85 - 0.6 * wet;
    roadMat.metalness = 0.05 + 0.3 * wet;
    walkMat.roughness = 0.9 - 0.35 * wet;
    walkMat.metalness = 0.02 + 0.12 * wet;
    markMat.emissiveIntensity = 0.015 + 0.1 * (1 - ctx.env.dayFactor);
    // Road paint is a strong albedo; dim it in full daylight so it does not
    // clip to pure white.
    markMat.color.setScalar(1 - 0.45 * Math.max(0, Math.min(1, ctx.env.dayFactor)));
  }

  function dispose(): void {
    clearGroup(group);
    solidBuilder.reset();
    roadBuilder.reset();
    walkBuilder.reset();
    markBuilder.reset();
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
  const canalMidZ = (canal.z0 + canal.z1) / 2;
  const canalDepth = canal.z1 - canal.z0;

  // Far slab (everything beyond the canal) and near slab (the camera bank).
  out.add(
    boxAt(x1 - x0, 1.2, canal.z0 - zFar, (x0 + x1) / 2, -0.6, (zFar + canal.z0) / 2),
    ROLE_BASE,
    1,
  );
  out.add(
    boxAt(x1 - x0, 1.2, zNear - canal.z1, (x0 + x1) / 2, -0.6, (canal.z1 + zNear) / 2),
    ROLE_BASE,
    1,
  );
  // Side slabs beside the canal.
  out.add(
    boxAt(canal.x0 - x0, 1.2, canalDepth, (x0 + canal.x0) / 2, -0.6, canalMidZ),
    ROLE_BASE,
    1,
  );
  out.add(
    boxAt(x1 - canal.x1, 1.2, canalDepth, (canal.x1 + x1) / 2, -0.6, canalMidZ),
    ROLE_BASE,
    1,
  );
  // Canal bed so the water never shows a hole.
  out.add(
    boxAt(canal.x1 - canal.x0, 0.4, canalDepth, (canal.x0 + canal.x1) / 2, canal.waterY - 0.9, canalMidZ),
    ROLE_BED,
    1,
  );

  // Quay walls: far wall faces +Z, near wall faces -Z.
  const wallH = Math.abs(canal.waterY) + 0.5;
  const wallY = canal.quayY - wallH / 2;
  out.add(quadAt(canal.x1 - canal.x0, wallH, (canal.x0 + canal.x1) / 2, wallY, canal.z0), ROLE_WALL, 1);
  out.add(
    quadAt(canal.x1 - canal.x0, wallH, (canal.x0 + canal.x1) / 2, wallY, canal.z1, Math.PI),
    ROLE_WALL,
    1,
  );

  // Stone copings along both quay edges (skipping the bridges).
  const spans = holesAroundBridges(layout, canal.x0, canal.x1);
  for (const span of spans) {
    const w = span[1] - span[0];
    if (w <= 0.2) continue;
    const cx = (span[0] + span[1]) / 2;
    out.add(boxAt(w, 0.26, 0.62, cx, 0.13, canal.z0 + 0.31), ROLE_COPING, 1);
    out.add(boxAt(w, 0.26, 0.62, cx, 0.13, canal.z1 - 0.31), ROLE_COPING, 1);
  }

  // Bridge decks (usually one): deck, kerbs, railing posts and piers.
  for (const bridge of layout.bridges) {
    const w = bridge.x1 - bridge.x0;
    const d = bridge.z1 - bridge.z0;
    const cx = (bridge.x0 + bridge.x1) / 2;
    const cz = (bridge.z0 + bridge.z1) / 2;
    out.add(boxAt(w, 0.4, d, cx, bridge.deckY - 0.2, cz), ROLE_BRIDGE, 1);
    out.add(groundAt(w - 0.6, d, cx, bridge.deckY + 0.011, cz), ROLE_BRIDGE, 0.86);
    for (const side of [-1, 1]) {
      const edgeX = side < 0 ? bridge.x0 + 0.22 : bridge.x1 - 0.22;
      // Kerb + hand rail: reads as a bridge rather than a wall.
      out.add(boxAt(0.44, 0.34, d, edgeX, bridge.deckY + 0.17, cz), ROLE_COPING, 0.9);
      out.add(boxAt(0.1, 0.06, d, edgeX, bridge.deckY + 1.06, cz), ROLE_WALL, 1.25);
      out.add(boxAt(0.09, 0.06, d, edgeX, bridge.deckY + 0.66, cz), ROLE_WALL, 1.1);
      const posts = Math.max(2, Math.round(d / 2.6));
      for (let i = 0; i <= posts; i++) {
        const pz = bridge.z0 + (d * i) / posts;
        out.add(boxAt(0.11, 0.94, 0.11, edgeX, bridge.deckY + 0.6, pz), ROLE_WALL, 1.05);
      }
    }
    // Piers down to the canal bed.
    out.add(boxAt(1.7, 3.4, 1.7, cx, bridge.deckY - 1.9, bridge.z0 + 2.6), ROLE_BRIDGE, 0.82);
    out.add(boxAt(1.7, 3.4, 1.7, cx, bridge.deckY - 1.9, bridge.z1 - 2.6), ROLE_BRIDGE, 0.82);
  }
}

/** x spans of `[x0, x1]` with the bridge footprints cut out. */
function holesAroundBridges(layout: Layout, x0: number, x1: number): [number, number][] {
  const spans: [number, number][] = [[x0, x1]];
  for (const bridge of layout.bridges) {
    const out: [number, number][] = [];
    for (const [a, b] of spans) {
      if (bridge.x1 <= a || bridge.x0 >= b) {
        out.push([a, b]);
        continue;
      }
      if (bridge.x0 > a) out.push([a, bridge.x0]);
      if (bridge.x1 < b) out.push([bridge.x1, b]);
    }
    spans.length = 0;
    spans.push(...out);
  }
  return spans;
}

/** Carriageway surfaces with a little tonal variation so the asphalt reads. */
function buildRoads(layout: Layout, out: MeshBuilder): void {
  const main = layout.road.main;
  const cross = layout.road.cross;

  // Main street, sliced along X for subtle tonal banding.
  const strips = Math.max(1, Math.round((main.x1 - main.x0) / 9));
  const stripW = (main.x1 - main.x0) / strips;
  for (let i = 0; i < strips; i++) {
    const x = main.x0 + stripW * (i + 0.5);
    const shade = 0.92 + 0.16 * hash01(i * 7.13 + 0.5);
    out.add(groundAt(stripW + 0.02, main.z1 - main.z0, x, 0.02, (main.z0 + main.z1) / 2), 0, shade);
  }
  // The cross street is split around the main carriageway to avoid coplanar
  // geometry; the junction itself is covered by the main street.
  out.add(
    groundAt(cross.x1 - cross.x0, main.z0 - cross.z0, (cross.x0 + cross.x1) / 2, 0.02, (cross.z0 + main.z0) / 2),
    0,
    0.96,
  );
  out.add(
    groundAt(cross.x1 - cross.x0, cross.z1 - main.z1, (cross.x0 + cross.x1) / 2, 0.02, (main.z1 + cross.z1) / 2),
    0,
    0.96,
  );
}

/** Pavements (raised kerbs), the near-bank promenade and its kerb faces. */
function buildPavements(layout: Layout, out: MeshBuilder): void {
  const cross = layout.road.cross;
  const pushSplit = (x0: number, x1: number, z0: number, z1: number, h: number, shade: number): void => {
    if (x1 - x0 <= 0.01 || z1 - z0 <= 0.01) return;
    // Cut the cross street out of the slab so the road stays drivable.
    const pieces: [number, number][] = [];
    if (cross.x0 > x0 && cross.x1 < x1) {
      pieces.push([x0, cross.x0], [cross.x1, x1]);
    } else if (cross.x0 <= x0 && cross.x1 > x0) {
      pieces.push([Math.min(x1, cross.x1), x1]);
    } else if (cross.x0 < x1 && cross.x1 >= x1) {
      pieces.push([x0, Math.max(x0, cross.x0)]);
    } else {
      pieces.push([x0, x1]);
    }
    for (const [a, b] of pieces) {
      if (b - a <= 0.01) continue;
      out.add(boxAt(b - a, h, z1 - z0, (a + b) / 2, h / 2, (z0 + z1) / 2), 0, shade);
      // A slightly darker kerb face along the carriageway side.
      out.add(boxAt(b - a, h * 0.9, 0.12, (a + b) / 2, h * 0.45, z1 - 0.06), 0, shade * 0.72);
    }
  };

  for (const rect of layout.sidewalks) {
    pushSplit(rect.x0, rect.x1, rect.z0, rect.z1, 0.16, 1);
  }

  // Promenade on the near bank (the camera side).
  const canal = layout.canal;
  const depth = Math.max(0, layout.bounds.maxZ - canal.z1);
  if (depth > 0) {
    pushSplit(layout.bounds.minX, layout.bounds.maxX, canal.z1, layout.bounds.maxZ, 0.14, 0.9);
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
  if (xStart === xEnd) {
    xStart = road.main.x0;
    xEnd = road.main.x1;
  }

  // Main street: dividers between neighbouring lanes.
  const sortedX = [...new Set(xLanes)].sort((a, b) => a - b);
  for (let i = 0; i < sortedX.length - 1; i++) {
    const mid = (sortedX[i] + sortedX[i + 1]) / 2;
    if (Math.abs(mid) < 0.01) {
      // Solid double centre line, broken at the junction.
      solidLine(out, AXIS_X, mid - 0.19, xStart, xEnd, 0.15, skip, y);
      solidLine(out, AXIS_X, mid + 0.19, xStart, xEnd, 0.15, skip, y);
    } else {
      dashLine(out, AXIS_X, mid, xStart, xEnd, 0.14, skip, y);
    }
  }

  // Cross street: a single centre line, broken around the junction.
  const sortedZ = [...new Set(zLanes)].sort((a, b) => a - b);
  for (let i = 0; i < sortedZ.length - 1; i++) {
    const mid = (sortedZ[i] + sortedZ[i + 1]) / 2;
    const main = road.main;
    if (main.z0 - zStart > 0.1) {
      out.add(groundAt(0.16, main.z0 - zStart, mid, y, (zStart + main.z0) / 2), 0, 0.95);
    }
    if (zEnd - main.z1 > 0.1) {
      out.add(groundAt(0.16, zEnd - main.z1, mid, y, (main.z1 + zEnd) / 2), 0, 0.95);
    }
  }

  // Edge lines along the main carriageway.
  if (xEnd - xStart > 0.1) {
    out.add(groundAt(xEnd - xStart, 0.12, (xStart + xEnd) / 2, y, road.main.z0 + 0.35), 0, 0.8);
    out.add(groundAt(xEnd - xStart, 0.12, (xStart + xEnd) / 2, y, road.main.z1 - 0.35), 0, 0.8);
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

  // Stop lines (one per lane).
  for (const line of road.stopLines) {
    if (line.axis === AXIS_X) {
      out.add(groundAt(STOP_LINE_WIDTH, line.width, line.pos, y, line.coord), 0, 1);
    } else {
      out.add(groundAt(line.width, STOP_LINE_WIDTH, line.coord, y, line.pos), 0, 1);
    }
  }
}

/** A solid line along one axis, broken wherever a skip rectangle overlaps. */
function solidLine(
  out: MeshBuilder,
  axis: number,
  pos: number,
  from: number,
  to: number,
  width: number,
  skip: { x0: number; x1: number; z0: number; z1: number }[],
  y: number,
): void {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  const cuts: [number, number][] = [];
  for (const rect of skip) {
    const a = (axis === AXIS_X ? rect.x0 : rect.z0) - 0.8;
    const b = (axis === AXIS_X ? rect.x1 : rect.z1) + 0.8;
    if (b > start && a < end) cuts.push([Math.max(a, start), Math.min(b, end)]);
  }
  cuts.sort((p, q) => p[0] - q[0]);
  let cursor = start;
  const emit = (a: number, b: number): void => {
    if (b - a <= 0.05) return;
    if (axis === AXIS_X) out.add(groundAt(b - a, width, (a + b) / 2, y, pos), 0, 1);
    else out.add(groundAt(width, b - a, pos, y, (a + b) / 2), 0, 1);
  };
  for (const [a, b] of cuts) {
    emit(cursor, a);
    cursor = Math.max(cursor, b);
  }
  emit(cursor, end);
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
    if (len <= 0.02) continue;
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
