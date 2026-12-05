/**
 * Traffic light heads: a housing with three lamps for every entry of
 * `layout.trafficLights`. The active lamp comes from `ctx.sim.signals`.
 */
import * as THREE from 'three';
import {
  SIGNAL_GREEN,
  SIGNAL_RED,
  SIGNAL_YELLOW,
  type FrameContext,
  type Layout,
  type TrafficLight,
} from '../../contract';
import { getRadialTexture, scratch, shadedBoxGeometry, withVertexColors } from './util';

const LAMP_ORDER = [SIGNAL_RED, SIGNAL_YELLOW, SIGNAL_GREEN];
const LAMP_OFFSETS = [0.42, 0, -0.42];

/** Bright colour of an active lamp (red, yellow, green). */
const ACTIVE: readonly (readonly [number, number, number])[] = [
  [3.6, 0.16, 0.1],
  [3.6, 2.6, 0.18],
  [0.18, 3.4, 0.6],
];
/** Colour of a dark lamp. */
const DARK: readonly [number, number, number] = [0.05, 0.05, 0.06];

export interface SignalSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  rebuild(layout: Layout): void;
  dispose(): void;
}

interface SignalMeshes {
  housing: THREE.InstancedMesh;
  pole: THREE.InstancedMesh;
  lamp: THREE.InstancedMesh;
  glow: THREE.InstancedMesh;
}

export function createSignalSystem(): SignalSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-signals';

  const housingGeo = shadedBoxGeometry();
  const poleGeo = new THREE.CylinderGeometry(0.075, 0.09, 1, 8, 1);
  poleGeo.translate(0, 0.5, 0); // origin at the base
  withVertexColors(poleGeo);
  const lampGeo = withVertexColors(shadedBoxGeometry());
  const glowGeo = new THREE.PlaneGeometry(1, 1);
  withVertexColors(glowGeo);

  const housingMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x191c24, fog: true });
  const poleMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x0d0f15, fog: true });
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const glowMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: getRadialTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });

  let meshes: SignalMeshes | null = null;
  let lights: TrafficLight[] = [];

  function clear(): void {
    if (!meshes) return;
    for (const mesh of Object.values(meshes)) {
      group.remove(mesh);
      mesh.dispose();
    }
    meshes = null;
  }

  function build(layout: Layout): void {
    clear();
    lights = layout.trafficLights;
    const n = lights.length;
    const housing = new THREE.InstancedMesh(housingGeo, housingMat, Math.max(1, n));
    const pole = new THREE.InstancedMesh(poleGeo, poleMat, Math.max(1, n));
    const lamp = new THREE.InstancedMesh(lampGeo, lampMat, Math.max(1, n * 3));
    const glow = new THREE.InstancedMesh(glowGeo, glowMat, Math.max(1, n * 3));
    for (const mesh of [housing, pole, lamp, glow]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.instanceColor!.needsUpdate = true;
      group.add(mesh);
    }
    glow.renderOrder = 2;
    meshes = { housing, pole, lamp, glow };

    // Static parts: the housing and the pole never move.
    for (let i = 0; i < n; i++) {
      const tl = lights[i];
      scratch.quat.setFromAxisAngle(scratch.up, tl.rotY);
      scratch.pos.set(tl.x, tl.y, tl.z);
      scratch.scale.set(0.52, 1.32, 0.34);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      housing.setMatrixAt(i, scratch.mat);

      const poleH = Math.max(0.5, tl.y - 0.66);
      scratch.pos.set(tl.x, 0, tl.z);
      scratch.scale.set(1, poleH, 1);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      pole.setMatrixAt(i, scratch.mat);
    }
    housing.count = n;
    pole.count = n;
    housing.instanceMatrix.needsUpdate = true;
    pole.instanceMatrix.needsUpdate = true;
  }

  function update(ctx: FrameContext): void {
    if (!meshes) return;
    const signals = ctx.sim.signals;
    const n = Math.min(lights.length, Math.floor(signals.length));
    let nLamp = 0;
    let nGlow = 0;
    for (let i = 0; i < n; i++) {
      const tl = lights[i];
      const state = Math.round(signals[i]);
      const ch = Math.cos(tl.rotY);
      const sh = Math.sin(tl.rotY);
      for (let k = 0; k < 3; k++) {
        const dy = LAMP_OFFSETS[k];
        const lx = 0;
        const lz = 0.2;
        const wx = tl.x + lx * ch + lz * sh;
        const wz = tl.z - lx * sh + lz * ch;
        scratch.quat.setFromAxisAngle(scratch.up, tl.rotY);
        scratch.pos.set(wx, tl.y + dy, wz);
        scratch.scale.set(0.26, 0.26, 0.1);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        meshes.lamp.setMatrixAt(nLamp, scratch.mat);
        const on = state === LAMP_ORDER[k];
        const c = on ? ACTIVE[k] : DARK;
        meshes.lamp.setColorAt(nLamp, scratch.color.setRGB(c[0], c[1], c[2]));
        nLamp++;

        // soft halo in front of the active lamp
        scratch.pos.set(wx + lz * sh * 0.08, tl.y + dy, wz + lz * ch * 0.08);
        scratch.scale.set(1.5, 1.5, 1);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        meshes.glow.setMatrixAt(nGlow, scratch.mat);
        if (on) {
          meshes.glow.setColorAt(nGlow, scratch.color.setRGB(c[0] * 0.5, c[1] * 0.5, c[2] * 0.5));
        } else {
          meshes.glow.setColorAt(nGlow, scratch.color.setRGB(0, 0, 0));
        }
        nGlow++;
      }
    }
    meshes.lamp.count = nLamp;
    meshes.glow.count = nGlow;
    for (const mesh of [meshes.lamp, meshes.glow]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose(): void {
    clear();
    housingGeo.dispose();
    poleGeo.dispose();
    lampGeo.dispose();
    glowGeo.dispose();
    housingMat.dispose();
    poleMat.dispose();
    lampMat.dispose();
    glowMat.dispose();
  }

  return { group, update, rebuild: build, dispose };
}
