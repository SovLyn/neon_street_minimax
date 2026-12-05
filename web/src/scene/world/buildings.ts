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
  quadAt,
  type WorldPart,
} from './util';

/** Height of the (darker) ground floor. */
function groundFloorHeight(h: number): number {
  return Math.min(3.4, h * 0.36);
}

/** A window instance of the instanced window grid. */
interface WindowSlot {
  x: number;
  y: number;
  z: number;
  rotY: number;
  w: number;
  h: number;
  seed: number;
  warm: boolean;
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
    roughness: 0.88,
    metalness: 0.04,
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
  let lastLit = -1;
  let lastDay = -1;

  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();

  function rebuild(layout: Layout): void {
    clearGroup(group);
    bodyBuilder.geometries.length = 0;
    bodyBuilder.tints.length = 0;
    bodyBuilder.shades.length = 0;
    glowBuilder.geometries.length = 0;
    glowBuilder.tints.length = 0;
    glowBuilder.shades.length = 0;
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
      glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.name = 'building-shopfronts';
      group.add(glowMesh);
    }

    // --- windows -----------------------------------------------------------
    const count = slots.length;
    litAmount = new Float32Array(count);
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(plane.attributes.position.count * 3).fill(1), 3),
    );
    windowMesh = new THREE.InstancedMesh(plane, windowMat, count);
    windowMesh.name = 'building-windows';
    windowMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    for (let i = 0; i < count; i++) {
      const s = slots[i];
      tmpEuler.set(0, s.rotY, 0);
      tmpQuat.setFromEuler(tmpEuler);
      tmpPos.set(s.x, s.y, s.z);
      tmpScale.set(s.w, s.h, 1);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      windowMesh.setMatrixAt(i, tmpMatrix);
    }
    windowMesh.instanceMatrix.needsUpdate = true;
    windowMesh.computeBoundingSphere();
    group.add(windowMesh);
    lastLit = -1;
    lastDay = -1;

    // --- roof beacons ------------------------------------------------------
    if (beacons.length > 0) {
      const sphere = new THREE.SphereGeometry(0.17, 6, 4);
      sphere.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(sphere.attributes.position.count * 3).fill(1), 3),
      );
      beaconMesh = new THREE.InstancedMesh(sphere, beaconMat, beacons.length);
      beaconMesh.name = 'building-beacons';
      beaconMesh.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(beacons.length * 3),
        3,
      );
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        tmpEuler.set(0, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(b.x, b.y, b.z);
        tmpScale.set(1, 1, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        beaconMesh.setMatrixAt(i, tmpMatrix);
      }
      beaconMesh.instanceMatrix.needsUpdate = true;
      beaconMesh.computeBoundingSphere();
      group.add(beaconMesh);
    }

    if (theme) applyTheme(theme);
  }

  function applyTheme(next: Theme): void {
    theme = next;
    const palette = next.building.map((hex) => new THREE.Color(hex));
    if (bodyMesh) bodyBuilder.applyPalette(bodyMesh.geometry, palette);
    lastDay = -1;
  }

  function update(ctx: FrameContext): void {
    const env = ctx.env;
    const day = env.dayFactor;

    // Glass looks like glass in daylight and like a dark hole at night.
    const glassChanged = Math.abs(day - lastDay) > 0.004;
    const glassR = 0.03 + 0.09 * day;
    const glassG = 0.04 + 0.11 * day;
    const glassB = 0.06 + 0.15 * day;
    const glowScale = 0.25 + 1.5 * (1 - day);

    if (windowMesh) {
      const lit = env.windowLit;
      const k = ctx.dt > 0 ? 1 - Math.exp(-ctx.dt / 0.22) : 0;
      const colors = windowMesh.instanceColor;
      let dirty = glassChanged;
      if (colors) {
        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          const target = s.seed < lit ? 1 : 0;
          let value = litAmount[i];
          if (value !== target) {
            value += (target - value) * k;
            if (Math.abs(target - value) < 0.003) value = target;
            litAmount[i] = value;
            dirty = true;
          }
          if (!dirty) continue;
          const glowR = (s.warm ? 1.0 : 0.45) * 1.75 * glowScale;
          const glowG = (s.warm ? 0.72 : 0.78) * 1.75 * glowScale;
          const glowB = (s.warm ? 0.42 : 1.0) * 1.75 * glowScale;
          colors.setXYZ(
            i,
            glassR + (glowR - glassR) * value,
            glassG + (glowG - glassG) * value,
            glassB + (glowB - glassB) * value,
          );
        }
        if (dirty) colors.needsUpdate = true;
      }
      lastLit = lit;
      lastDay = day;
    }

    // Shopfront glow fades out during the day.
    const shopK = 0.22 + 0.78 * (1 - day);
    glowMat.color.setRGB(1.0 * shopK, 0.72 * shopK, 0.42 * shopK);

    // Blinking red beacons on the antennas.
    if (beaconMesh) {
      const colors = beaconMesh.instanceColor;
      if (colors) {
        for (let i = 0; i < beacons.length; i++) {
          const b = beacons[i];
          const s = Math.sin(ctx.time * 2.1 + b.phase);
          const k = Math.max(0, s) ** 10;
          const v = 0.25 + 3.2 * k;
          colors.setXYZ(i, v, v * 0.12, v * 0.08);
        }
        colors.needsUpdate = true;
      }
    }
  }

  function dispose(): void {
    clearGroup(group);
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
    const gf = groundFloorHeight(b.h);
    const cos = Math.cos(b.rotY);
    const sin = Math.sin(b.rotY);
    /** Local building coordinates -> world coordinates. */
    const toWorld = (lx: number, lz: number): { x: number; z: number } => ({
      x: b.x + lx * cos + lz * sin,
      z: b.z - lx * sin + lz * cos,
    });
    /** World coordinates -> local building coordinates. */
    const toLocal = (wx: number, wz: number): { x: number; z: number } => ({
      x: (wx - b.x) * cos - (wz - b.z) * sin,
      z: (wx - b.x) * sin + (wz - b.z) * cos,
    });

    // --- body ---------------------------------------------------------------
    body.add(boxAt(b.w, gf, b.d, b.x, gf / 2, b.z, b.rotY), tint, 0.52);
    let split = b.h;
    let upperW = b.w;
    let upperD = b.d;
    if (b.style === 2) {
      // Stepped tower: a narrower upper section.
      split = gf + (b.h - gf) * 0.68;
      upperW = b.w * 0.78;
      upperD = b.d * 0.78;
      body.add(
        boxAt(upperW, b.h - split, upperD, b.x, split + (b.h - split) / 2, b.z, b.rotY),
        tint,
        0.92,
      );
      body.add(boxAt(upperW + 0.3, 0.3, upperD + 0.3, b.x, split + 0.15, b.z, b.rotY), tint, 1.12);
    } else {
      body.add(boxAt(b.w, b.h - gf, b.d, b.x, gf + (b.h - gf) / 2, b.z, b.rotY), tint, 1);
    }
    // Roof slab / parapet.
    body.add(boxAt(b.w + 0.35, 0.35, b.d + 0.35, b.x, b.h + 0.175, b.z, b.rotY), tint, 0.78);

    // --- facade style -------------------------------------------------------
    if (b.style === 0) {
      // A cornice above the shopfronts.
      body.add(boxAt(b.w + 0.3, 0.3, b.d + 0.3, b.x, gf + 0.15, b.z, b.rotY), tint, 1.15);
    } else if (b.style === 1) {
      // Vertical pilasters on the front and both sides.
      const count = Math.max(2, Math.min(6, Math.round(b.w / 4)));
      for (let i = 0; i <= count; i++) {
        const lx = -b.w / 2 + (b.w * i) / count;
        const p = toWorld(lx, b.d / 2 + 0.14);
        body.add(boxAt(0.36, b.h - gf, 0.28, p.x, gf + (b.h - gf) / 2, p.z, b.rotY), tint, 1.18);
      }
      for (const side of [-1, 1]) {
        const p = toWorld((side * b.w) / 2 + side * 0.14, 0);
        body.add(boxAt(0.28, b.h - gf, b.d * 0.9, p.x, gf + (b.h - gf) / 2, p.z, b.rotY), tint, 1.12);
      }
    } else if (b.style === 3) {
      // Horizontal bands.
      for (let i = 1; i <= 2; i++) {
        const y = gf + ((b.h - gf) * i) / 3;
        body.add(boxAt(b.w + 0.24, 0.22, b.d + 0.24, b.x, y, b.z, b.rotY), tint, 1.16);
      }
    }

    // --- shopfronts ---------------------------------------------------------
    const bays = Math.max(1, Math.min(3, Math.round(b.w / 6)));
    const bayW = Math.min(3.6, (b.w / bays) * 0.72);
    for (let i = 0; i < bays; i++) {
      const lx = -b.w / 2 + (b.w * (i + 0.5)) / bays;
      const recess = toWorld(lx, b.d / 2 + 0.03);
      const light = toWorld(lx, b.d / 2 + 0.07);
      // Dark recess.
      body.add(quadAt(bayW, 2.1, recess.x, 1.35, recess.z, b.rotY), tint, 0.1);
      // Warm shop light.
      glow.add(quadAt(bayW * 0.86, 1.75, light.x, 1.3, light.z, b.rotY), 0, 1);
    }

    // --- roof props ---------------------------------------------------------
    const roof = toWorld(b.roofX - b.x, b.roofZ - b.z);
    if (b.roofKind === ROOF_TANK) {
      body.add(cylinderAt(0.95, 1.15, 1.5, roof.x, b.h + 1.15, roof.z, 8), tint, 0.9);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.7;
        body.add(
          boxAt(0.12, 0.45, 0.12, roof.x + Math.cos(a) * 0.75, b.h + 0.22, roof.z + Math.sin(a) * 0.75),
          tint,
          0.7,
        );
      }
    } else if (b.roofKind === ROOF_ANTENNA) {
      body.add(cylinderAt(0.06, 0.09, 3.4, roof.x, b.h + 1.7, roof.z, 5), tint, 0.8);
      beacons.push({ x: roof.x, y: b.h + 3.45, z: roof.z, phase: rng.range(0, Math.PI * 2) });
    } else if (b.roofKind === ROOF_BILLBOARD_FRAME) {
      const sign = rooftopSigns.get(b.id);
      if (sign) {
        const bottom = sign.y - sign.h / 2;
        const local = toLocal(sign.x, sign.z);
        for (const side of [-1, 1]) {
          const p = toWorld(local.x + side * sign.w * 0.34, local.z);
          body.add(
            boxAt(0.22, Math.max(0.4, bottom - b.h), 0.22, p.x, (bottom + b.h) / 2, p.z),
            tint,
            0.85,
          );
        }
      }
    } else {
      // Flat roof: a small stairwell hut.
      const hut = toWorld(b.roofX - b.x, b.roofZ - b.z);
      body.add(boxAt(2.2, 1.3, 2.6, hut.x, b.h + 0.65, hut.z, b.rotY), tint, 0.72);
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
      if (rows < 1 || yTo - yFrom < 0.8) return;
      const cellH = (yTo - yFrom) / rows;
      const winH = Math.min(1.7, cellH * 0.52);
      const cellW = width / Math.max(1, Math.round(width / 2.4));
      const cols = Math.max(1, Math.round(width / 2.4));
      const winW = Math.min(1.6, cellW * 0.5);
      for (let r = 0; r < rows; r++) {
        const ly = yFrom + (r + 0.5) * cellH;
        for (let c = 0; c < cols; c++) {
          const lx = -width / 2 + (c + 0.5) * cellW;
          const p = toWorld(lx, depth / 2 + 0.06);
          slots.push({
            x: p.x,
            y: ly,
            z: p.z,
            rotY: b.rotY,
            w: winW,
            h: winH,
            seed: rng.next(),
            warm: rng.next() < 0.62,
          });
        }
      }
      if (!sideFaces) return;
      const sideCols = Math.max(1, Math.floor(depth / 3.4));
      const sideCell = depth / sideCols;
      const sideW = Math.min(1.4, sideCell * 0.45);
      for (const side of [-1, 1]) {
        for (let r = 0; r < rows; r++) {
          const ly = yFrom + (r + 0.5) * cellH;
          for (let c = 0; c < sideCols; c++) {
            const lz = -depth / 2 + (c + 0.5) * sideCell;
            const p = toWorld((side * width) / 2 + side * 0.06, lz);
            slots.push({
              x: p.x,
              y: ly,
              z: p.z,
              rotY: b.rotY + (side > 0 ? Math.PI / 2 : -Math.PI / 2),
              w: sideW,
              h: winH,
              seed: rng.next(),
              warm: rng.next() < 0.62,
            });
          }
        }
      }
    };

    const rows = Math.max(1, b.windowRows);
    const yStart = gf + 0.6;
    const yEnd = Math.max(yStart + 0.8, b.h - 0.8);
    const frontRow = b.z > -32;
    if (b.style === 2) {
      addGrid(yStart, split - 0.5, Math.max(1, Math.round(rows * 0.7)), b.w, b.d, frontRow);
      addGrid(
        split + 0.7,
        Math.max(split + 1.4, b.h - 0.8),
        Math.max(1, Math.round(rows * 0.3)),
        upperW,
        upperD,
        false,
      );
    } else {
      addGrid(yStart, yEnd, rows, b.w, b.d, frontRow);
    }
  }
}
