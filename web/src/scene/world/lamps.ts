/**
 * Street lamps: pole + arm (merged), an emissive head per lamp (which is the
 * pickable object) and a cheap additive light pool on the ground.
 */
import * as THREE from 'three';
import type { FrameContext, Layout, Pickable, Theme } from '../../contract';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clearGroup, radialTexture, type WorldPart } from './util';

/** Radius of the light pool drawn on the ground. */
const POOL_SIZE = 7.0;

interface LampEntry {
  id: number;
  index: number;
  head: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
}

export interface LampsPart extends WorldPart {
  readonly group: THREE.Group;
  readonly pickables: Pickable[];
}

export function createLamps(): LampsPart {
  const group = new THREE.Group();
  group.name = 'static-world-lamps';

  const pickables: Pickable[] = [];
  const entries: LampEntry[] = [];

  const poleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x1b1f27),
    roughness: 0.55,
    metalness: 0.6,
  });
  const headGeometry = new THREE.BoxGeometry(0.46, 0.2, 0.92);
  const poolTexture = radialTexture(128, 1.7);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    toneMapped: true,
    fog: true,
  });

  let poleMesh: THREE.Mesh | null = null;
  let poolMesh: THREE.InstancedMesh | null = null;
  let theme: Theme | null = null;

  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();

  function rebuild(layout: Layout): void {
    clearGroup(group);
    pickables.length = 0;
    entries.length = 0;

    const poleGeometries: THREE.BufferGeometry[] = [];
    const poolTransforms: { x: number; z: number }[] = [];

    for (const lamp of layout.lamps) {
      const yaw = Math.atan2(lamp.armDirX, lamp.armDirZ);
      const armX = lamp.x + lamp.armDirX * lamp.armLen;
      const armZ = lamp.z + lamp.armDirZ * lamp.armLen;

      // Pole and base.
      const pole = new THREE.CylinderGeometry(0.075, 0.11, lamp.height, 6, 1);
      pole.translate(lamp.x, lamp.height / 2, lamp.z);
      poleGeometries.push(pole.toNonIndexed());
      const base = new THREE.CylinderGeometry(0.17, 0.2, 0.4, 6, 1);
      base.translate(lamp.x, 0.2, lamp.z);
      poleGeometries.push(base.toNonIndexed());

      // Arm.
      const arm = new THREE.BoxGeometry(0.11, 0.11, lamp.armLen);
      arm.rotateY(yaw);
      arm.translate(
        lamp.x + (lamp.armDirX * lamp.armLen) / 2,
        lamp.height,
        lamp.z + (lamp.armDirZ * lamp.armLen) / 2,
      );
      poleGeometries.push(arm.toNonIndexed());

      // Head: one mesh per lamp so that it can be picked and lit on its own.
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x22262f),
        roughness: 0.4,
        metalness: 0.4,
        emissive: new THREE.Color(0xffd9a0),
        emissiveIntensity: 0,
      });
      const head = new THREE.Mesh(headGeometry, material);
      head.name = `lamp-${lamp.id}`;
      head.position.set(armX, lamp.height - 0.12, armZ);
      head.rotation.y = yaw;
      group.add(head);

      const entry: LampEntry = { id: lamp.id, index: entries.length, head, material };
      entries.push(entry);
      pickables.push({ object: head, kind: 'lamp', id: lamp.id });

      poolTransforms.push({ x: armX, z: armZ });
    }

    if (poleGeometries.length > 0) {
      const merged = mergeGeometries(poleGeometries, false);
      for (const g of poleGeometries) g.dispose();
      if (merged) {
        poleMesh = new THREE.Mesh(merged, poleMat);
        poleMesh.name = 'lamp-poles';
        group.add(poleMesh);
      }
    }

    if (poolTransforms.length > 0) {
      const plane = new THREE.PlaneGeometry(1, 1);
      plane.rotateX(-Math.PI / 2);
      plane.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(plane.attributes.position.count * 3).fill(1), 3),
      );
      poolMesh = new THREE.InstancedMesh(plane, poolMat, poolTransforms.length);
      poolMesh.name = 'lamp-pools';
      poolMesh.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(poolTransforms.length * 3),
        3,
      );
      for (let i = 0; i < poolTransforms.length; i++) {
        const p = poolTransforms[i];
        tmpEuler.set(0, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(p.x, 0.2, p.z);
        tmpScale.set(POOL_SIZE, POOL_SIZE, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        poolMesh.setMatrixAt(i, tmpMatrix);
      }
      poolMesh.instanceMatrix.needsUpdate = true;
      poolMesh.computeBoundingSphere();
      poolMesh.renderOrder = 3;
      group.add(poolMesh);
    }
  }

  function applyTheme(next: Theme): void {
    theme = next;
    // The lamp glass keeps a warm tint in every theme, only dimmed a bit.
    for (const entry of entries) {
      entry.material.emissive.setHex(0xffd9a0);
    }
  }

  function update(ctx: FrameContext): void {
    const sim = ctx.sim;
    const count = Math.min(sim.lampCount, entries.length);
    const street = Math.max(0.3, ctx.env.streetLight);
    for (let i = 0; i < count; i++) {
      const entry = entries[i];
      const on = (sim.lamps[entry.index * 2] ?? 0) > 0.5;
      const intensity = Math.max(0, Math.min(1, sim.lamps[entry.index * 2 + 1] ?? 0));
      const level = on ? (0.45 + 1.55 * intensity) * street : 0;
      entry.material.emissiveIntensity = level * 2.6;
    }
    if (poolMesh) {
      const colors = poolMesh.instanceColor;
      if (colors) {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const on = (sim.lamps[entry.index * 2] ?? 0) > 0.5;
          const intensity = Math.max(0, Math.min(1, sim.lamps[entry.index * 2 + 1] ?? 0));
          const level = on ? intensity * street : 0;
          colors.setXYZ(i, level * 0.95, level * 0.78, level * 0.5);
        }
        colors.needsUpdate = true;
      }
    }
  }

  function dispose(): void {
    clearGroup(group);
    poleMat.dispose();
    headGeometry.dispose();
    poolTexture.dispose();
    poolMat.dispose();
    pickables.length = 0;
    entries.length = 0;
  }

  return { group, rebuild, applyTheme, update, dispose, pickables };
}
