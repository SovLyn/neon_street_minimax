/**
 * Pedestrians: dark low-poly silhouettes (torso, head, swinging legs) with an
 * optional umbrella. All parts are instanced; the walk cycle comes from the
 * `phase` field of the simulation record.
 */
import * as THREE from 'three';
import {
  MAX_PEDS,
  PED_HEADING,
  PED_PHASE,
  PED_SCALE,
  PED_STATE,
  PED_STRIDE,
  PED_TINT,
  PED_UMBRELLA,
  PED_X,
  PED_Z,
  type FrameContext,
  type Theme,
} from '../../contract';
import { scratch, shadedBoxGeometry } from './util';

const PED_WALK = 0;
const PED_CROSS = 2;

const LEG_HEIGHT = 0.78;
const TORSO_HEIGHT = 0.62;
const HEAD_HEIGHT = 0.24;

/** Per-tint colours, refreshed when the theme changes. */
const coatColors: THREE.Color[] = [];
const umbrellaColors: THREE.Color[] = [];
let themeKey = '';

function refreshTheme(theme: Theme): void {
  if (theme.id === themeKey) return;
  themeKey = theme.id;
  coatColors.length = 0;
  umbrellaColors.length = 0;
  for (let i = 0; i < 6; i++) {
    const facade = new THREE.Color(theme.building[i % theme.building.length]);
    const neon = new THREE.Color(theme.neon[i % theme.neon.length]);
    coatColors.push(facade.clone().lerp(neon, 0.3).multiplyScalar(0.85));
    umbrellaColors.push(neon.clone().multiplyScalar(0.5));
  }
}

export interface PedSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  dispose(): void;
}

export function createPedSystem(): PedSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-pedestrians';

  // Origin at the base of the part (so it can be placed on the ground).
  const torsoGeo = shadedBoxGeometry().translate(0, 0.5, 0);
  const headGeo = shadedBoxGeometry().translate(0, 0.5, 0);
  // Origin at the hip: the leg swings about it.
  const legGeo = shadedBoxGeometry().translate(0, -0.5, 0);
  const umbrellaGeo = new THREE.ConeGeometry(1, 1, 10, 1);
  umbrellaGeo.translate(0, 0.5, 0);
  const umbrellaColorsAttr = new Float32Array(umbrellaGeo.attributes.position.count * 3).fill(1);
  umbrellaGeo.setAttribute('color', new THREE.BufferAttribute(umbrellaColorsAttr, 3));

  const bodyMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  const headMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x2a2e38, fog: true });
  const legMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x1b1e26, fog: true });
  const umbrellaMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    fog: true,
  });

  const torso = new THREE.InstancedMesh(torsoGeo, bodyMat, MAX_PEDS);
  const head = new THREE.InstancedMesh(headGeo, headMat, MAX_PEDS);
  const legs = new THREE.InstancedMesh(legGeo, legMat, MAX_PEDS * 2);
  const umbrella = new THREE.InstancedMesh(umbrellaGeo, umbrellaMat, MAX_PEDS);
  const meshes = [torso, head, legs, umbrella];
  for (const mesh of meshes) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor!.needsUpdate = true;
    group.add(mesh);
  }

  const swingQuat = new THREE.Quaternion();
  const localAxis = new THREE.Vector3(0, 0, 1);

  function update(ctx: FrameContext): void {
    refreshTheme(ctx.theme);
    const peds = ctx.sim.peds;
    const count = Math.min(ctx.sim.pedCount, MAX_PEDS);
    let nTorso = 0;
    let nHead = 0;
    let nLegs = 0;
    let nUmbrella = 0;

    for (let i = 0; i < count; i++) {
      const o = i * PED_STRIDE;
      const x = peds[o + PED_X];
      const z = peds[o + PED_Z];
      const heading = peds[o + PED_HEADING];
      const state = Math.round(peds[o + PED_STATE]);
      const umbrellaFlag = peds[o + PED_UMBRELLA] > 0.5;
      const scale = Math.max(0.6, peds[o + PED_SCALE] || 1);
      const phase = peds[o + PED_PHASE];
      const tint = Math.abs(Math.round(peds[o + PED_TINT])) % 6;

      const walking = state === PED_WALK || state === PED_CROSS;
      const swing = walking ? Math.sin(phase) * 0.55 : 0;
      const bob = walking ? Math.abs(Math.sin(phase)) * 0.03 : 0;

      const ch = Math.cos(heading);
      const sh = Math.sin(heading);
      scratch.quat.setFromAxisAngle(scratch.up, -heading);

      const hipY = LEG_HEIGHT * scale;
      const torsoY = hipY + bob;
      const headY = hipY + TORSO_HEIGHT * scale + bob;

      // torso
      scratch.pos.set(x, torsoY, z);
      scratch.scale.set(0.44 * scale, TORSO_HEIGHT * scale, 0.27 * scale);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      torso.setMatrixAt(nTorso, scratch.mat);
      torso.setColorAt(nTorso, coatColors[tint]);
      nTorso++;

      // head
      scratch.pos.set(x, headY, z);
      scratch.scale.set(0.22 * scale, HEAD_HEIGHT * scale, 0.22 * scale);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      head.setMatrixAt(nHead, scratch.mat);
      head.setColorAt(nHead, scratch.color.setRGB(1, 1, 1));
      nHead++;

      // legs
      for (let s = 0; s < 2; s++) {
        const lateral = s === 0 ? 0.1 : -0.1;
        const hipX = x - lateral * sh;
        const hipZ = z + lateral * ch;
        swingQuat.setFromAxisAngle(localAxis, s === 0 ? swing : -swing);
        scratch.quat2.multiplyQuaternions(scratch.quat, swingQuat);
        scratch.mat.compose(
          scratch.pos.set(hipX, hipY, hipZ),
          scratch.quat2,
          scratch.scale.set(0.16 * scale, LEG_HEIGHT * scale, 0.18 * scale),
        );
        legs.setMatrixAt(nLegs, scratch.mat);
        nLegs++;
      }

      // umbrella
      if (umbrellaFlag) {
        const uy = headY + HEAD_HEIGHT * scale + 0.08 * scale;
        swingQuat.setFromAxisAngle(localAxis, 0.12);
        scratch.quat2.multiplyQuaternions(scratch.quat, swingQuat);
        scratch.mat.compose(
          scratch.pos.set(x, uy, z),
          scratch.quat2,
          scratch.scale.set(0.62 * scale, 0.36 * scale, 0.62 * scale),
        );
        umbrella.setMatrixAt(nUmbrella, scratch.mat);
        umbrella.setColorAt(nUmbrella, umbrellaColors[tint]);
        nUmbrella++;
      }
    }

    torso.count = nTorso;
    head.count = nHead;
    legs.count = nLegs;
    umbrella.count = nUmbrella;
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose(): void {
    for (const mesh of meshes) {
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }

  return { group, update, dispose };
}
