/**
 * Street lamps: pole + arm (one merged mesh), a lit head per lamp (the
 * pickable object), a soft additive glow and a cheap light pool on the
 * ground - no real light sources are created per lamp.
 */
import * as THREE from 'three';
import type { FrameContext, Layout, Pickable, Theme } from '../../contract';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clearGroup, radialTexture, type WorldPart } from './util';

/** Radius of the light pool drawn on the ground. */
const POOL_SIZE = 9.0;

/** Warm lamp glass colour (independent of the theme). */
const LAMP_TINT = new THREE.Color(0xffd7a0);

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
    color: new THREE.Color(0x232833),
    roughness: 0.6,
    metalness: 0.55,
  });
  const headGeometry = new THREE.BoxGeometry(0.42, 0.2, 0.86);
  const glowTexture = radialTexture(64, 2.0);
  const glowMat = new THREE.PointsMaterial({
    map: glowTexture,
    size: 2.6,
    sizeAttenuation: true,
    vertexColors: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: true,
    fog: false,
  });
  const poolTexture = radialTexture(128, 1.7);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    toneMapped: true,
    fog: false,
  });

  let poleMesh: THREE.Mesh | null = null;
  let poolMesh: THREE.InstancedMesh | null = null;
  let glowPoints: THREE.Points | null = null;
  let theme: Theme | null = null;

  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3(1, 1, 1);

  function rebuild(layout: Layout): void {
    clearGroup(group);
    poleMesh = null;
    poolMesh = null;
    glowPoints = null;
    pickables.length = 0;
    entries.length = 0;

    const poleGeometries: THREE.BufferGeometry[] = [];
    const heads: { x: number; z: number }[] = [];

    for (const lamp of layout.lamps) {
      const height = Math.max(3, lamp.height);
      const armLen = Math.max(0.6, lamp.armLen);
      const dirX = lamp.armDirX;
      const dirZ = lamp.armDirZ;
      const yaw = Math.atan2(dirX, dirZ);
      const armX = lamp.x + dirX * armLen;
      const armZ = lamp.z + dirZ * armLen;

      // Pole, base and arm.
      const pole = new THREE.CylinderGeometry(0.075, 0.11, height, 6, 1);
      pole.translate(lamp.x, height / 2, lamp.z);
      poleGeometries.push(pole);
      const base = new THREE.CylinderGeometry(0.16, 0.2, 0.45, 6, 1);
      base.translate(lamp.x, 0.22, lamp.z);
      poleGeometries.push(base);
      const arm = new THREE.BoxGeometry(0.1, 0.1, armLen);
      arm.rotateY(yaw);
      arm.translate(lamp.x + (dirX * armLen) / 2, height - 0.06, lamp.z + (dirZ * armLen) / 2);
      poleGeometries.push(arm);
      // Small brace under the arm.
      const brace = new THREE.BoxGeometry(0.07, Math.hypot(armLen * 0.55, 0.7), 0.07);
      brace.rotateX(Math.atan2(armLen * 0.55, 0.7));
      brace.rotateY(yaw);
      brace.translate(
        lamp.x + (dirX * armLen) / 2,
        height - 0.06 - 0.33,
        lamp.z + (dirZ * armLen) / 2,
      );
      poleGeometries.push(brace);

      // Head: one mesh per lamp so it can be picked and dimmed on its own.
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x1a1e26),
        roughness: 0.45,
        metalness: 0.45,
        emissive: LAMP_TINT.clone(),
        emissiveIntensity: 0,
      });
      material.userData.owned = true;
      const head = new THREE.Mesh(headGeometry, material);
      head.name = `lamp-${lamp.id}`;
      head.position.set(armX, height - 0.18, armZ);
      head.rotation.y = yaw;
      group.add(head);

      const entry: LampEntry = { id: lamp.id, index: entries.length, head, material };
      entries.push(entry);
      pickables.push({ object: head, kind: 'lamp', id: lamp.id });
      heads.push({ x: armX, z: armZ });
    }

    if (poleGeometries.length > 0) {
      const merged = mergeGeometries(
        poleGeometries.map((g) => (g.index ? g.toNonIndexed() : g)),
        false,
      );
      for (const g of poleGeometries) g.dispose();
      if (merged) {
        merged.computeBoundingSphere();
        poleMesh = new THREE.Mesh(merged, poleMat);
        poleMesh.name = 'lamp-poles';
        group.add(poleMesh);
      }
    }

    if (heads.length > 0) {
      // Light pools on the ground (one instanced draw call).
      const plane = new THREE.PlaneGeometry(1, 1);
      plane.rotateX(-Math.PI / 2);
      const pools = new THREE.InstancedMesh(plane, poolMat, heads.length);
      pools.name = 'lamp-pools';
      pools.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(heads.length * 3), 3);
      for (let i = 0; i < heads.length; i++) {
        tmpEuler.set(0, 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(heads[i].x, 0.19, heads[i].z);
        tmpScale.set(POOL_SIZE, POOL_SIZE, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        pools.setMatrixAt(i, tmpMatrix);
      }
      tmpScale.set(1, 1, 1);
      pools.instanceMatrix.needsUpdate = true;
      pools.computeBoundingSphere();
      pools.renderOrder = 3;
      poolMesh = pools;
      group.add(pools);

      // Soft glow around every head (a single Points cloud, camera facing).
      const positions = new Float32Array(heads.length * 3);
      const colors = new Float32Array(heads.length * 3);
      for (let i = 0; i < heads.length; i++) {
        const lamp = layout.lamps[i];
        positions[i * 3] = heads[i].x;
        positions[i * 3 + 1] = lamp ? Math.max(3, lamp.height) - 0.2 : 5;
        positions[i * 3 + 2] = heads[i].z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeBoundingSphere();
      const points = new THREE.Points(geo, glowMat);
      points.name = 'lamp-glows';
      points.renderOrder = 3;
      glowPoints = points;
      group.add(points);
    }

    applyTheme(theme ?? null);
  }

  function applyTheme(next: Theme | null): void {
    theme = next;
    // Lamps keep their warm sodium tint in every theme.
    LAMP_TINT.set(0xffd7a0);
  }

  function update(ctx: FrameContext): void {
    const sim = ctx.sim;
    const count = Math.min(sim.lampCount, entries.length);
    const street = Math.max(0.35, Math.min(1, ctx.env.streetLight));
    const dayK = 1 - Math.max(0, Math.min(1, ctx.env.dayFactor));

    const glowColors = glowPoints
      ? (glowPoints.geometry.getAttribute('color') as THREE.BufferAttribute | undefined)
      : undefined;
    const poolColors = poolMesh?.instanceColor ?? null;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const onRaw = i < count ? sim.lamps[entry.index * 2] : 0;
      const intensityRaw = i < count ? sim.lamps[entry.index * 2 + 1] : 0;
      const on = Number.isFinite(onRaw) ? onRaw > 0.5 : false;
      const intensity = Number.isFinite(intensityRaw) ? Math.max(0, Math.min(1, intensityRaw)) : 0;
      const level = on ? (0.4 + 0.6 * intensity) * street : 0;
      entry.material.emissiveIntensity = level * 2.4 * (0.45 + 0.55 * dayK);

      if (glowColors) {
        const k = level * (0.35 + 0.65 * dayK);
        glowColors.setXYZ(i, 1.0 * k, 0.82 * k, 0.55 * k);
      }
      if (poolColors) {
        const k = level * 0.85;
        poolColors.setXYZ(i, 1.0 * k, 0.78 * k, 0.5 * k);
      }
    }

    if (glowColors) glowColors.needsUpdate = true;
    if (poolColors) poolColors.needsUpdate = true;
  }

  function dispose(): void {
    clearGroup(group);
    poleMat.dispose();
    headGeometry.dispose();
    glowTexture.dispose();
    glowMat.dispose();
    poolTexture.dispose();
    poolMat.dispose();
    pickables.length = 0;
    entries.length = 0;
  }

  return { group, rebuild, applyTheme, update, dispose, pickables };
}
