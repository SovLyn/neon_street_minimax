/**
 * Building bodies, shopfronts, roof props and the window grid.
 *
 * Bodies are merged into a single vertex-coloured mesh (recoloured from the
 * theme palette), the windows live in one InstancedMesh whose per-instance
 * colour fades between "glass" and "lit" over about half a second, and the
 * roof antenna beacons blink in a second InstancedMesh.
 */
import * as THREE from 'three';
import {
  ROOF_ANTENNA,
  ROOF_BILLBOARD_FRAME,
  ROOF_TANK,
  SIGN_ROOFTOP,
  type FrameContext,
  type Layout,
  type Theme,
} from '../../contract';
import {
  MeshBuilder,
  Rng,
  boxAt,
  clearGroup,
  cylinderAt,
  hash01,
  localToWorld,
  quadAt,
  type WorldPart,
} from './util';

/** Height of the (darker) ground floor. */
function groundFloorHeight(h: number): number {
  return Math.min(3.4, Math.max(2.6, h * 0.32));
}

/** A window instance of the instanced window grid. */
interface WindowSlot {
  x: number;
  y: number;
  z: number;
  rotY: number;
  w: number;
  h: number;
  /** Threshold in 0..1: the window is lit while `threshold < env.windowLit`. */
  threshold: number;
  /** Warm (interior bulb) or cool (fluorescent) light. */
  warm: boolean;
  /** Per-window brightness so a facade never looks like a uniform grid. */
  gain: number;
}

/** A blinking roof beacon. */
interface Beacon {
  x: number;
  y: number;
  z: number;
  phase: number;
}

export interface BuildingsPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createBuildings(): BuildingsPart {
  const group = new THREE.Group();
  group.name = 'static-world-buildings';

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.06,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });
  const windowMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });
  const beaconMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });

  const bodyBuilder = new MeshBuilder();
  const glowBuilder = new MeshBuilder();

  let bodyMesh: THREE.Mesh | null = null;
  let glowMesh: THREE.Mesh | null = null;
  let windowMesh: THREE.InstancedMesh | null = null;
  let beaconMesh: THREE.InstancedMesh | null = null;

  // Window instance state (CPU side).
  let slots: WindowSlot[] = [];
  let litAmount: Float32Array = new Float32Array(0);
  let beacons: Beacon[] = [];

  let theme: Theme | null = null;
  let lastDay = -2;

  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();

  function rebuild(layout: Layout): void {
    clearGroup(group);
    bodyMesh = null;
    glowMesh = null;
    windowMesh = null;
    beaconMesh = null;
    bodyBuilder.reset();
    glowBuilder.reset();
    slots = [];
    beacons = [];

    buildBodies(layout, bodyBuilder, glowBuilder, slots, beacons);

    const bodyGeo = bodyBuilder.build();
    if (bodyGeo) {
      bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
      bodyMesh.name = 'building-bodies';
      group.add(bodyMesh);
    }
    const glowGeo = glowBuilder.build();
    if (glowGeo) {
      glowBuilder.applyShaded(glowGeo, (_tint, shade, out) => out.setScalar(shade));
      glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.name = 'building-shopfronts';
      group.add(glowMesh);
    }

    // --- windows -----------------------------------------------------------
    const count = slots.length;
    litAmount = new Float32Array(count);
    if (count > 0) {
      const plane = new THREE.PlaneGeometry(1, 1);
      plane.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(plane.attributes.position.count * 3).fill(1), 3),
      );
      const mesh = new THREE.InstancedMesh(plane, windowMat, count);
      mesh.name = 'building-windows';
      const colors = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
      mesh.instanceColor = colors;
      for (let i = 0; i < count; i++) {
        const s = slots[i];
        tmpEuler.set(0, s.rotY, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(s.x, s.y, s.z);
        tmpScale.set(s.w, s.h, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        mesh.setMatrixAt(i, tmpMatrix);
        // Start unlit so the first frame does not flash.
        colors.setXYZ(i, 0.02, 0.025, 0.04);
      }
      mesh.instanceMatrix.needsUpdate = true;
      colors.needsUpdate = true;
      mesh.computeBoundingSphere();
      windowMesh = mesh;
      group.add(mesh);
    }
    lastDay = -2;

    // --- roof beacons ------------------------------------------------------
    if (beacons.length > 0) {
      const sphere = new THREE.SphereGeometry(0.18, 6, 4);
      sphere.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(sphere.attributes.position.count * 3).fill(1), 3),
      );
      const mesh = new THREE.InstancedMesh(sphere, beaconMat, beacons.length);
      mesh.name = 'building-beacons';
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(beacons.length * 3), 3);
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        tmpPos.set(b.x, b.y, b.z);
        tmpScale.set(1, 1, 1);
        tmpMatrix.compose(tmpPos, tmpQuat.identity(), tmpScale);
        mesh.setMatrixAt(i, tmpMatrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      beaconMesh = mesh;
      group.add(mesh);
    }

    if (theme) applyTheme(theme);
  }

  function applyTheme(next: Theme): void {
    theme = next;
    const palette = next.building.map((hex) => new THREE.Color(hex));
    if (palette.length === 0) palette.push(new THREE.Color(0x2a2f3a));
    if (bodyMesh) {
      // Facades are lifted out of pure black with a small cool ambient term:
      // neon-noir silhouettes still need their edges to read.
      bodyBuilder.applyShaded(bodyMesh.geometry, (tint, shade, out) => {
        const base = palette[tint % palette.length] ?? palette[0];
        out.setRGB(
          Math.min(0.8, base.r * shade) + 0.05,
          Math.min(0.8, base.g * shade) + 0.055,
          Math.min(0.8, base.b * shade) + 0.075,
        );
      });
    }
    lastDay = -2;
  }

  function update(ctx: FrameContext): void {
    const env = ctx.env;
    const day = Math.min(1, Math.max(0, env.dayFactor));
    const dayChanged = Math.abs(day - lastDay) > 0.004;

    // Facades read as near-black silhouettes in the bundled night theme, so
    // they are lifted in daylight to keep the block legible at noon.
    bodyMat.color.setScalar(0.85 + 1.1 * day);

    // Glass looks like glass in daylight and like a dark hole at night.
    const glassR = 0.008 + 0.2 * day;
    const glassG = 0.012 + 0.26 * day;
    const glassB = 0.022 + 0.34 * day;
    const litScale = 1 - 0.82 * day;

    if (windowMesh && windowMesh.instanceColor) {
      const lit = env.windowLit;
      const k = ctx.dt > 0 ? 1 - Math.exp(-ctx.dt / 0.16) : 0;
      const colors = windowMesh.instanceColor;
      let dirty = dayChanged;
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        const target = s.threshold < lit ? 1 : 0;
        let value = litAmount[i];
        if (value !== target) {
          value = ctx.dt > 0 ? value + (target - value) * k : target;
          if (Math.abs(target - value) < 0.004) value = target;
          litAmount[i] = value;
          dirty = true;
        }
        if (!dirty) continue;
        const warmR = 0.78 * s.gain * litScale;
        const warmG = 0.56 * s.gain * litScale;
        const warmB = 0.33 * s.gain * litScale;
        const coolR = 0.4 * s.gain * litScale;
        const coolG = 0.56 * s.gain * litScale;
        const coolB = 0.82 * s.gain * litScale;
        const lr = s.warm ? warmR : coolR;
        const lg = s.warm ? warmG : coolG;
        const lb = s.warm ? warmB : coolB;
        colors.setXYZ(
          i,
          glassR + (lr - glassR) * value,
          glassG + (lg - glassG) * value,
          glassB + (lb - glassB) * value,
        );
      }
      if (dirty) colors.needsUpdate = true;
    }
    lastDay = day;

    // Shopfront glow: warm interior light at night, dark glazing by day.
    const shopK = Math.max(0, 1 - day * 1.15);
    glowMat.color.setRGB(
      0.05 + 0.95 * shopK,
      0.065 + 0.72 * shopK,
      0.09 + 0.44 * shopK,
    );

    // Blinking red beacons on the antennas.
    if (beaconMesh && beaconMesh.instanceColor) {
      const colors = beaconMesh.instanceColor;
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        const s = Math.sin(ctx.time * 2.1 + b.phase);
        const k = Math.max(0, s) ** 12;
        const v = 0.3 + 2.6 * k;
        colors.setXYZ(i, v, v * 0.09, v * 0.07);
      }
      colors.needsUpdate = true;
    }
  }

  function dispose(): void {
    clearGroup(group);
    bodyBuilder.reset();
    glowBuilder.reset();
    bodyMat.dispose();
    glowMat.dispose();
    windowMat.dispose();
    beaconMat.dispose();
  }

  return { group, rebuild, applyTheme, update, dispose };
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

/** Build every building body, shopfront, roof prop and window slot. */
function buildBodies(
  layout: Layout,
  body: MeshBuilder,
  glow: MeshBuilder,
  slots: WindowSlot[],
  beacons: Beacon[],
): void {
  const rooftopSigns = new Map<number, { x: number; y: number; z: number; w: number; h: number }>();
  for (const sign of layout.signs) {
    if (sign.kind === SIGN_ROOFTOP) {
      rooftopSigns.set(sign.buildingId, { x: sign.x, y: sign.y, z: sign.z, w: sign.w, h: sign.h });
    }
  }

  for (const b of layout.buildings) {
    const rng = new Rng(b.seed);
    const tint = b.tint % 6;
    const h = Math.max(3.2, b.h);
    const w = Math.max(2, b.w);
    const d = Math.max(2, b.d);
    const gf = groundFloorHeight(h);
    const stepped = b.style === 2 && h > gf + 6;
    const split = stepped ? gf + (h - gf) * 0.68 : h;
    const upperW = stepped ? w * 0.8 : w;
    const upperD = stepped ? d * 0.8 : d;

    const toWorld = (lx: number, lz: number): { x: number; z: number } =>
      localToWorld(b.x, b.z, b.rotY, lx, lz);
    const toLocal = (wx: number, wz: number): { x: number; z: number } => {
      const cos = Math.cos(b.rotY);
      const sin = Math.sin(b.rotY);
      return { x: (wx - b.x) * cos - (wz - b.z) * sin, z: (wx - b.x) * sin + (wz - b.z) * cos };
    };

    // --- body ---------------------------------------------------------------
    body.add(boxAt(w, gf, d, b.x, gf / 2, b.z, b.rotY), tint, 0.55);
    if (stepped) {
      body.add(
        boxAt(upperW, split - gf, upperD, b.x, gf + (split - gf) / 2, b.z, b.rotY),
        tint,
        0.9,
      );
      body.add(boxAt(upperW + 0.3, 0.3, upperD + 0.3, b.x, split + 0.15, b.z, b.rotY), tint, 1.15);
      body.add(
        boxAt(upperW, h - split, upperD, b.x, split + (h - split) / 2, b.z, b.rotY),
        tint,
        1.0,
      );
    } else {
      body.add(boxAt(w, h - gf, d, b.x, gf + (h - gf) / 2, b.z, b.rotY), tint, 1);
    }
    // Roof slab / parapet on the actual top section.
    body.add(boxAt(upperW + 0.34, 0.4, upperD + 0.34, b.x, h + 0.2, b.z, b.rotY), tint, 0.8);
    // A darker plinth keeps the facade from floating on the pavement.
    body.add(boxAt(w + 0.2, 0.5, d + 0.2, b.x, 0.25, b.z, b.rotY), tint, 0.4);

    // --- facade style -------------------------------------------------------
    if (b.style === 0) {
      // A cornice above the shopfronts.
      body.add(boxAt(w + 0.32, 0.32, d + 0.32, b.x, gf + 0.16, b.z, b.rotY), tint, 1.2);
    } else if (b.style === 1) {
      // Vertical pilasters along the front.
      const count = Math.max(2, Math.min(7, Math.round(w / 3.6)));
      for (let i = 0; i <= count; i++) {
        const lx = -w / 2 + (w * i) / count;
        const p = toWorld(lx, d / 2 + 0.16);
        body.add(boxAt(0.34, h - gf, 0.3, p.x, gf + (h - gf) / 2, p.z, b.rotY), tint, 1.22);
      }
      for (const side of [-1, 1]) {
        const p = toWorld((side * w) / 2 + side * 0.15, 0);
        body.add(boxAt(0.26, h - gf, d * 0.92, p.x, gf + (h - gf) / 2, p.z, b.rotY), tint, 1.12);
      }
    } else if (b.style === 3) {
      // Horizontal floors slabs.
      const bands = Math.max(2, Math.min(6, Math.round((h - gf) / 3.4)));
      for (let i = 1; i <= bands; i++) {
        const y = gf + ((h - gf) * i) / (bands + 1);
        body.add(boxAt(upperW + 0.26, 0.2, upperD + 0.26, b.x, y, b.z, b.rotY), tint, 1.2);
      }
    }

    // --- shopfronts ---------------------------------------------------------
    const bays = Math.max(1, Math.min(3, Math.round(w / 6)));
    const bayW = Math.min(3.8, (w / bays) * 0.74);
    const shopH = Math.min(2.3, gf - 0.7);
    for (let i = 0; i < bays; i++) {
      const lx = -w / 2 + (w * (i + 0.5)) / bays;
      const faceZ = d / 2;
      // Dark recess with a bright interior behind the glass.
      const recess = toWorld(lx, faceZ + 0.03);
      body.add(quadAt(bayW, shopH, recess.x, 0.55 + shopH / 2, recess.z, b.rotY), tint, 0.12);
      const light = toWorld(lx, faceZ + 0.06);
      glow.add(
        quadAt(bayW * 0.9, shopH * 0.86, light.x, 0.62 + shopH / 2, light.z, b.rotY),
        0,
        rng.range(0.55, 1),
      );
      // Mullions split the glazing into panes.
      for (let m = -1; m <= 1; m += 2) {
        const post = toWorld(lx + (m * bayW) / 4, faceZ + 0.1);
        body.add(boxAt(0.08, shopH, 0.1, post.x, 0.55 + shopH / 2, post.z, b.rotY), tint, 0.22);
      }
      // Doorway for the middle bay.
      if (i === Math.floor(bays / 2)) {
        const door = toWorld(lx, faceZ + 0.08);
        body.add(quadAt(0.95, shopH * 0.98, door.x, 0.5 + shopH / 2, door.z, b.rotY), tint, 0.3);
      }
      // Canopy above the shopfront (styles 0 and 3).
      if (b.style === 0 || b.style === 3) {
        const canopy = toWorld(lx, faceZ + 0.42);
        body.add(boxAt(bayW + 0.5, 0.14, 0.85, canopy.x, gf - 0.18, canopy.z, b.rotY), tint, 0.66);
      }
      // Step in front of the shop.
      const step = toWorld(lx, faceZ + 0.3);
      body.add(boxAt(bayW + 0.2, 0.12, 0.6, step.x, 0.06, step.z, b.rotY), tint, 0.7);
    }

    // --- roof props ---------------------------------------------------------
    const roof = toWorld(b.roofX - b.x, b.roofZ - b.z);
    if (b.roofKind === ROOF_TANK) {
      body.add(cylinderAt(0.9, 1.1, 1.5, roof.x, h + 1.15, roof.z, 8), tint, 0.92);
      body.add(cylinderAt(0.2, 0.2, 0.1, roof.x, h + 1.95, roof.z, 6), tint, 0.7);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.7;
        body.add(
          boxAt(0.12, 0.48, 0.12, roof.x + Math.cos(a) * 0.72, h + 0.24, roof.z + Math.sin(a) * 0.72),
          tint,
          0.7,
        );
      }
    } else if (b.roofKind === ROOF_ANTENNA) {
      body.add(cylinderAt(0.06, 0.1, 3.6, roof.x, h + 1.8, roof.z, 5), tint, 0.8);
      for (let i = 0; i < 3; i++) {
        body.add(boxAt(0.9 - i * 0.18, 0.05, 0.05, roof.x, h + 1.6 + i * 0.7, roof.z), tint, 0.75);
      }
      beacons.push({ x: roof.x, y: h + 3.66, z: roof.z, phase: rng.range(0, Math.PI * 2) });
    } else if (b.roofKind === ROOF_BILLBOARD_FRAME) {
      const sign = rooftopSigns.get(b.id);
      if (sign) {
        const bottom = Math.max(h + 0.3, sign.y - sign.h / 2);
        const local = toLocal(sign.x, sign.z);
        for (const side of [-1, 1]) {
          const p = toWorld(local.x + side * sign.w * 0.34, local.z);
          body.add(boxAt(0.22, bottom - h, 0.22, p.x, (bottom + h) / 2, p.z), tint, 0.88);
        }
        // Base beam between the legs.
        const mid = toWorld(local.x, local.z);
        body.add(boxAt(sign.w * 0.72, 0.16, 0.2, mid.x, bottom - 0.08, mid.z), tint, 0.8);
      }
    } else {
      // Flat roof: a stairwell hut plus a couple of AC boxes.
      const hut = toWorld(b.roofX - b.x, b.roofZ - b.z);
      body.add(boxAt(2.2, 1.3, 2.6, hut.x, h + 0.65, hut.z, b.rotY), tint, 0.75);
      for (let i = 0; i < 2; i++) {
        const p = toWorld(rng.range(-upperW * 0.3, upperW * 0.3), rng.range(-upperD * 0.3, upperD * 0.3));
        body.add(boxAt(0.9, 0.7, 0.7, p.x, h + 0.35, p.z, b.rotY), tint, 0.62);
      }
    }

    // --- windows ------------------------------------------------------------
    const addGrid = (
      yFrom: number,
      yTo: number,
      rows: number,
      width: number,
      depth: number,
      sideFaces: boolean,
    ): void => {
      if (rows < 1 || yTo - yFrom < 0.9) return;
      const cellH = (yTo - yFrom) / rows;
      const winH = Math.min(1.4, cellH * 0.46);
      const cols = Math.max(1, Math.min(14, Math.round(width / 2.4)));
      const cellW = width / cols;
      const winW = Math.min(1.05, cellW * 0.38);
      for (let r = 0; r < rows; r++) {
        const ly = yFrom + (r + 0.5) * cellH;
        for (let c = 0; c < cols; c++) {
          const lx = -width / 2 + (c + 0.5) * cellW;
          const p = toWorld(lx, depth / 2 + 0.07);
          slots.push({
            x: p.x,
            y: ly,
            z: p.z,
            rotY: b.rotY,
            w: winW,
            h: winH,
            threshold: hash01(b.seed * 0.017 + r * 7.31 + c * 3.77),
            warm: hash01(b.seed * 0.031 + r * 2.17 + c * 5.53) < 0.62,
            gain: 0.62 + 0.55 * hash01(b.seed * 0.007 + r * 1.93 + c * 9.11),
          });
        }
      }
      if (!sideFaces) return;
      const sideCols = Math.max(1, Math.min(8, Math.floor(depth / 3.2)));
      const sideCell = depth / sideCols;
      const sideW = Math.min(0.95, sideCell * 0.36);
      for (const side of [-1, 1]) {
        for (let r = 0; r < rows; r++) {
          const ly = yFrom + (r + 0.5) * cellH;
          for (let c = 0; c < sideCols; c++) {
            const lz = -depth / 2 + (c + 0.5) * sideCell;
            const p = toWorld((side * width) / 2 + side * 0.07, lz);
            slots.push({
              x: p.x,
              y: ly,
              z: p.z,
              rotY: b.rotY + (side > 0 ? Math.PI / 2 : -Math.PI / 2),
              w: sideW,
              h: winH,
              threshold: hash01(b.seed * 0.023 + r * 4.13 + c * 6.71 + (side > 0 ? 17 : 31)),
              warm: hash01(b.seed * 0.041 + r * 3.37 + c * 1.91) < 0.55,
              gain: 0.5 + 0.5 * hash01(b.seed * 0.011 + r * 8.27 + c * 2.53),
            });
          }
        }
      }
    };

    const rows = Math.max(1, b.windowRows);
    const yStart = gf + 0.7;
    const yEnd = Math.max(yStart + 0.9, h - 0.9);
    const sideFaces = b.z > -32;
    if (stepped) {
      addGrid(yStart, split - 0.6, Math.max(1, Math.round(rows * 0.7)), w, d, sideFaces);
      addGrid(
        split + 0.8,
        Math.max(split + 1.6, h - 0.9),
        Math.max(1, Math.round(rows * 0.35)),
        upperW,
        upperD,
        false,
      );
    } else {
      addGrid(yStart, yEnd, rows, w, d, sideFaces);
    }
  }
}
