/**
 * Street furniture: benches, vending machines, bins, hydrants, trees,
 * quay railings, bollards, kiosks, manholes and crates.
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
import { MeshBuilder, clearGroup, type WorldPart } from './util';

/** Palette of the furniture (index = "tint" of the mesh builder). */
const PALETTE = [
  new THREE.Color(0x5b4a38), // bench wood
  new THREE.Color(0x3d4a52), // vending body
  new THREE.Color(0x2f3438), // bin
  new THREE.Color(0x8c3a34), // hydrant
  new THREE.Color(0x2f5c39), // tree leaves
  new THREE.Color(0x4a5058), // railing
  new THREE.Color(0x35393f), // bollard
  new THREE.Color(0x4b4335), // kiosk
  new THREE.Color(0x24262a), // manhole
  new THREE.Color(0x6b5334), // crate
];

export interface PropsPart extends WorldPart {
  readonly group: THREE.Group;
}

export function createProps(): PropsPart {
  const group = new THREE.Group();
  group.name = 'static-world-props';

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.1,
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
  let theme: Theme | null = null;

  function rebuild(layout: Layout): void {
    clearGroup(group);
    bodyBuilder.geometries.length = 0;
    bodyBuilder.tints.length = 0;
    bodyBuilder.shades.length = 0;
    glowBuilder.geometries.length = 0;
    glowBuilder.tints.length = 0;
    glowBuilder.shades.length = 0;

    for (const prop of layout.props) {
      buildProp(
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
      glowBuilder.applyPalette(glowGeo, [new THREE.Color(0xffffff)]);
      glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.name = 'props-glow';
      group.add(glowMesh);
    }
  }

  function applyTheme(next: Theme): void {
    theme = next;
  }

  function update(ctx: FrameContext): void {
    // The glowing panels of vending machines and kiosks fade in at night.
    const k = 0.18 + 0.82 * (1 - ctx.env.dayFactor);
    glowMat.color.setRGB(k, k * 0.92, k * 0.78);
  }

  function dispose(): void {
    clearGroup(group);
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
  const s = scale;
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(s, s, s),
  );
  const add = (tint: number, shade: number, geo: THREE.BufferGeometry): void => {
    geo.applyMatrix4(matrix);
    body.add(geo, tint, shade);
  };
  const addGlow = (geo: THREE.BufferGeometry): void => {
    geo.applyMatrix4(matrix);
    glow.add(geo, 0, 1);
  };

  switch (kind) {
    case PROP_BENCH: {
      const seat = new THREE.BoxGeometry(1.8, 0.09, 0.52);
      seat.translate(0, 0.46, 0);
      add(0, 1, seat);
      const back = new THREE.BoxGeometry(1.8, 0.46, 0.08);
      back.translate(0, 0.72, -0.22);
      add(0, 0.92, back);
      for (const side of [-1, 1]) {
        const leg = new THREE.BoxGeometry(0.09, 0.46, 0.44);
        leg.translate(side * 0.78, 0.23, 0);
        add(5, 0.9, leg);
      }
      break;
    }
    case PROP_VENDING: {
      const shell = new THREE.BoxGeometry(0.92, 1.92, 0.72);
      shell.translate(0, 0.96, 0);
      add(1, 1, shell);
      const panel = new THREE.PlaneGeometry(0.66, 1.24);
      panel.translate(0, 1.24, 0.37);
      addGlow(panel);
      const slot = new THREE.BoxGeometry(0.66, 0.22, 0.06);
      slot.translate(0, 0.42, 0.36);
      add(5, 0.7, slot);
      break;
    }
    case PROP_BIN: {
      const bin = new THREE.CylinderGeometry(0.3, 0.26, 0.92, 8);
      bin.translate(0, 0.46, 0);
      add(2, 1, bin);
      const lid = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 8);
      lid.translate(0, 0.94, 0);
      add(5, 0.8, lid);
      break;
    }
    case PROP_HYDRANT: {
      const body = new THREE.CylinderGeometry(0.15, 0.18, 0.62, 8);
      body.translate(0, 0.31, 0);
      add(3, 1, body);
      const cap = new THREE.SphereGeometry(0.15, 8, 6);
      cap.translate(0, 0.66, 0);
      add(3, 0.9, cap);
      break;
    }
    case PROP_TREE: {
      const trunk = new THREE.CylinderGeometry(0.13, 0.19, 2.3, 6);
      trunk.translate(0, 1.15, 0);
      add(0, 0.7, trunk);
      const crown = new THREE.IcosahedronGeometry(1.15, 0);
      crown.scale(1, 1.15, 1);
      crown.translate(0, 3.0, 0);
      add(4, 1, crown);
      break;
    }
    case PROP_RAILING: {
      const length = Math.max(0.5, len);
      const rail = new THREE.BoxGeometry(length, 0.08, 0.08);
      rail.translate(0, 1.02, 0);
      add(5, 1, rail);
      const mid = new THREE.BoxGeometry(length, 0.06, 0.06);
      mid.translate(0, 0.58, 0);
      add(5, 0.85, mid);
      for (const side of [-1, 1]) {
        const post = new THREE.BoxGeometry(0.08, 1.08, 0.08);
        post.translate((side * length) / 2 - side * 0.06, 0.54, 0);
        add(5, 0.95, post);
      }
      break;
    }
    case PROP_BOLLARD: {
      const post = new THREE.CylinderGeometry(0.1, 0.12, 0.86, 8);
      post.translate(0, 0.43, 0);
      add(6, 1, post);
      const top = new THREE.SphereGeometry(0.11, 8, 6);
      top.translate(0, 0.88, 0);
      add(6, 0.9, top);
      break;
    }
    case PROP_KIOSK: {
      const body = new THREE.BoxGeometry(1.7, 2.1, 1.15);
      body.translate(0, 1.05, 0);
      add(7, 1, body);
      const roof = new THREE.BoxGeometry(2.0, 0.14, 1.45);
      roof.translate(0, 2.18, 0);
      add(5, 0.9, roof);
      const panel = new THREE.PlaneGeometry(1.3, 0.52);
      panel.translate(0, 1.62, 0.59);
      addGlow(panel);
      break;
    }
    case PROP_MANHOLE: {
      const disc = new THREE.CylinderGeometry(0.38, 0.38, 0.05, 12);
      disc.translate(0, 0.02, 0);
      add(8, 1, disc);
      break;
    }
    case PROP_CRATE: {
      const crate = new THREE.BoxGeometry(0.72, 0.62, 0.72);
      crate.translate(0, 0.31, 0);
      add(9, 1, crate);
      break;
    }
    default:
      break;
  }
}
