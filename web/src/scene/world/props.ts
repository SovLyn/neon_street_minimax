/**
 * Street furniture: benches, vending machines, bins, hydrants, trees, quay
 * railings, bollards, kiosks, manholes and crates.
 *
 * All props are static, so they are merged into two draw calls: one opaque
 * vertex coloured mesh and one emissive mesh for the vending machine and
 * kiosk panels.
 */
import * as THREE from 'three';
import {
  PROP_BENCH,
  PROP_BOLLARD,
  PROP_BIN,
  PROP_CRATE,
  PROP_HYDRANT,
  PROP_KIOSK,
  PROP_MANHOLE,
  PROP_RAILING,
  PROP_TREE,
  PROP_VENDING,
  type FrameContext,
  type Layout,
  type Theme,
} from '../../contract';
import { MeshBuilder, clearGroup, hash01, type WorldPart } from './util';

/** Palette of the furniture (index = "tint" of the mesh builder). */
const PALETTE = [
  new THREE.Color(0x6a5540), // bench wood
  new THREE.Color(0x46525c), // vending body
  new THREE.Color(0x2f3438), // bin
  new THREE.Color(0x8c3a34), // hydrant
  new THREE.Color(0x2f5c39), // tree leaves
  new THREE.Color(0x525a64), // railing
  new THREE.Color(0x35393f), // bollard
  new THREE.Color(0x4b4335), // kiosk
  new THREE.Color(0x24262a), // manhole
  new THREE.Color(0x6b5334), // crate
];

const TINT_BENCH = 0;
const TINT_VENDING = 1;
const TINT_BIN = 2;
const TINT_HYDRANT = 3;
const TINT_TREE = 4;
const TINT_RAILING = 5;
const TINT_BOLLARD = 6;
const TINT_KIOSK = 7;
const TINT_MANHOLE = 8;
const TINT_CRATE = 9;

export interface PropsPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createProps(): PropsPart {
  const group = new THREE.Group();
  group.name = 'static-world-props';

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.12,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });

  const bodyBuilder = new MeshBuilder();
  const glowBuilder = new MeshBuilder();

  let bodyMesh: THREE.Mesh | null = null;
  let glowMesh: THREE.Mesh | null = null;

  function rebuild(layout: Layout): void {
    clearGroup(group);
    bodyMesh = null;
    glowMesh = null;
    bodyBuilder.reset();
    glowBuilder.reset();

    for (const prop of layout.props) {
      buildProp(
        prop.id,
        prop.kind,
        prop.x,
        prop.y,
        prop.z,
        prop.rotY,
        prop.scale,
        prop.len,
        bodyBuilder,
        glowBuilder,
      );
    }

    const bodyGeo = bodyBuilder.build();
    if (bodyGeo) {
      bodyBuilder.applyPalette(bodyGeo, PALETTE);
      bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
      bodyMesh.name = 'props';
      group.add(bodyMesh);
    }
    const glowGeo = glowBuilder.build();
    if (glowGeo) {
      glowBuilder.applyShaded(glowGeo, (_tint, shade, out) => out.setScalar(shade));
      glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.name = 'props-glow';
      group.add(glowMesh);
    }
  }

  function applyTheme(_next: Theme): void {
    // The furniture palette is theme independent; only the glow reacts below.
  }

  function update(ctx: FrameContext): void {
    // The glowing panels of vending machines and kiosks fade in at night.
    const k = 0.1 + 0.9 * (1 - Math.max(0, Math.min(1, ctx.env.dayFactor)));
    glowMat.color.setRGB(1.0 * k, 0.94 * k, 0.8 * k);
  }

  function dispose(): void {
    clearGroup(group);
    bodyBuilder.reset();
    glowBuilder.reset();
    bodyMat.dispose();
    glowMat.dispose();
  }

  return { group, rebuild, applyTheme, update, dispose };
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

/** Build the geometry of one prop at its world position. */
function buildProp(
  id: number,
  kind: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
  scale: number,
  len: number,
  body: MeshBuilder,
  glow: MeshBuilder,
): void {
  const s = scale > 0.1 ? scale : 1;
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(s, s, s),
  );
  const add = (tint: number, shade: number, geo: THREE.BufferGeometry): void => {
    geo.applyMatrix4(matrix);
    body.add(geo, tint, shade);
  };
  const addGlow = (shade: number, geo: THREE.BufferGeometry): void => {
    geo.applyMatrix4(matrix);
    glow.add(geo, 0, shade);
  };
  const variant = hash01(id * 3.7 + kind * 11.3);

  switch (kind) {
    case PROP_BENCH: {
      const seat = new THREE.BoxGeometry(1.8, 0.09, 0.52);
      seat.translate(0, 0.46, 0);
      add(TINT_BENCH, 1, seat);
      for (let i = -1; i <= 1; i++) {
        const slat = new THREE.BoxGeometry(1.8, 0.06, 0.14);
        slat.translate(0, 0.74 + (i + 1) * 0.1, -0.22 - Math.abs(i) * 0.02);
        add(TINT_BENCH, 0.92, slat);
      }
      for (const side of [-1, 1]) {
        const leg = new THREE.BoxGeometry(0.09, 0.46, 0.44);
        leg.translate(side * 0.78, 0.23, 0);
        add(TINT_RAILING, 0.9, leg);
        const arm = new THREE.BoxGeometry(0.07, 0.36, 0.07);
        arm.translate(side * 0.82, 0.62, -0.2);
        add(TINT_RAILING, 0.95, arm);
      }
      break;
    }
    case PROP_VENDING: {
      const shell = new THREE.BoxGeometry(0.94, 1.94, 0.74);
      shell.translate(0, 0.97, 0);
      add(TINT_VENDING, 1, shell);
      const top = new THREE.BoxGeometry(1.0, 0.12, 0.8);
      top.translate(0, 1.98, 0);
      add(TINT_VENDING, 0.7, top);
      const panel = new THREE.PlaneGeometry(0.68, 1.22);
      panel.translate(0, 1.22, 0.38);
      addGlow(variant > 0.5 ? 1 : 0.75, panel);
      const slot = new THREE.BoxGeometry(0.68, 0.24, 0.06);
      slot.translate(0, 0.42, 0.37);
      add(TINT_RAILING, 0.6, slot);
      break;
    }
    case PROP_BIN: {
      const bin = new THREE.CylinderGeometry(0.3, 0.26, 0.92, 8);
      bin.translate(0, 0.46, 0);
      add(TINT_BIN, 1, bin);
      const lid = new THREE.CylinderGeometry(0.32, 0.32, 0.09, 8);
      lid.translate(0, 0.95, 0);
      add(TINT_RAILING, 0.8, lid);
      const band = new THREE.CylinderGeometry(0.305, 0.305, 0.08, 8, 1, true);
      band.translate(0, 0.66, 0);
      add(TINT_HYDRANT, 0.8, band);
      break;
    }
    case PROP_HYDRANT: {
      const body = new THREE.CylinderGeometry(0.15, 0.19, 0.64, 8);
      body.translate(0, 0.32, 0);
      add(TINT_HYDRANT, 1, body);
      const cap = new THREE.SphereGeometry(0.15, 8, 6);
      cap.translate(0, 0.68, 0);
      add(TINT_HYDRANT, 0.9, cap);
      for (const side of [-1, 1]) {
        const nozzle = new THREE.CylinderGeometry(0.06, 0.06, 0.1, 6);
        nozzle.rotateZ(Math.PI / 2);
        nozzle.translate(side * 0.17, 0.42, 0);
        add(TINT_HYDRANT, 0.85, nozzle);
      }
      break;
    }
    case PROP_TREE: {
      const planter = new THREE.BoxGeometry(1.1, 0.28, 1.1);
      planter.translate(0, 0.14, 0);
      add(TINT_RAILING, 0.7, planter);
      const trunk = new THREE.CylinderGeometry(0.12, 0.18, 2.4, 6);
      trunk.translate(0, 1.35, 0);
      add(TINT_BENCH, 0.55, trunk);
      const crown = new THREE.IcosahedronGeometry(1.1, 0);
      crown.scale(1, 1.2, 1);
      crown.translate(0, 3.0, 0);
      add(TINT_TREE, 1, crown);
      const crown2 = new THREE.IcosahedronGeometry(0.75, 0);
      crown2.translate(0.5, 3.5, -0.3);
      add(TINT_TREE, 1.15, crown2);
      break;
    }
    case PROP_RAILING: {
      const length = Math.max(0.5, len);
      const rail = new THREE.BoxGeometry(length, 0.08, 0.09);
      rail.translate(0, 1.04, 0);
      add(TINT_RAILING, 1, rail);
      const mid = new THREE.BoxGeometry(length, 0.07, 0.07);
      mid.translate(0, 0.62, 0);
      add(TINT_RAILING, 0.85, mid);
      const posts = Math.max(2, Math.min(9, Math.round(length / 1.7)));
      for (let i = 0; i <= posts; i++) {
        const px = -length / 2 + (length * i) / posts;
        const post = new THREE.BoxGeometry(0.08, 1.1, 0.08);
        post.translate(px, 0.55, 0);
        add(TINT_RAILING, 0.95, post);
      }
      // Vertical balusters between the posts.
      const bars = Math.max(2, Math.min(18, Math.round(length / 0.45)));
      for (let i = 0; i < bars; i++) {
        const px = -length / 2 + (length * (i + 0.5)) / bars;
        const bar = new THREE.BoxGeometry(0.035, 0.44, 0.035);
        bar.translate(px, 0.4, 0);
        add(TINT_RAILING, 0.8, bar);
      }
      break;
    }
    case PROP_BOLLARD: {
      const post = new THREE.CylinderGeometry(0.1, 0.12, 0.9, 8);
      post.translate(0, 0.45, 0);
      add(TINT_BOLLARD, 1, post);
      const top = new THREE.SphereGeometry(0.11, 8, 6);
      top.translate(0, 0.9, 0);
      add(TINT_BOLLARD, 0.9, top);
      const ring = new THREE.CylinderGeometry(0.105, 0.105, 0.05, 8, 1, true);
      ring.translate(0, 0.78, 0);
      add(TINT_HYDRANT, 0.8, ring);
      break;
    }
    case PROP_KIOSK: {
      const body = new THREE.BoxGeometry(1.7, 2.1, 1.15);
      body.translate(0, 1.05, 0);
      add(TINT_KIOSK, 1, body);
      const roof = new THREE.BoxGeometry(2.05, 0.16, 1.5);
      roof.translate(0, 2.2, 0);
      add(TINT_RAILING, 0.85, roof);
      const counter = new THREE.BoxGeometry(1.8, 0.09, 0.4);
      counter.translate(0, 1.08, 0.68);
      add(TINT_BENCH, 0.9, counter);
      const panel = new THREE.PlaneGeometry(1.34, 0.56);
      panel.translate(0, 1.66, 0.59);
      addGlow(variant > 0.4 ? 1 : 0.7, panel);
      const awning = new THREE.BoxGeometry(1.9, 0.06, 0.62);
      awning.rotateX(0.16);
      awning.translate(0, 2.06, 0.78);
      add(TINT_KIOSK, 0.65, awning);
      break;
    }
    case PROP_MANHOLE: {
      const disc = new THREE.CylinderGeometry(0.38, 0.38, 0.06, 12);
      disc.translate(0, 0.03, 0);
      add(TINT_MANHOLE, 1, disc);
      const ring = new THREE.CylinderGeometry(0.3, 0.3, 0.07, 12, 1, true);
      ring.translate(0, 0.035, 0);
      add(TINT_MANHOLE, 0.7, ring);
      break;
    }
    case PROP_CRATE: {
      const crate = new THREE.BoxGeometry(0.74, 0.64, 0.74);
      crate.translate(0, 0.32, 0);
      add(TINT_CRATE, 1, crate);
      for (const side of [-1, 1]) {
        const edge = new THREE.BoxGeometry(0.78, 0.08, 0.78);
        edge.translate(0, 0.32 + side * 0.2, 0);
        add(TINT_CRATE, 0.7, edge);
      }
      break;
    }
    default:
      break;
  }
}
