/**
 * Easter egg actors: the UFO, the sprinting cat and the lightning bolt.
 *
 * The simulation drains its event queue every frame, so the events are
 * consumed here and turned into short lived actors that clean themselves up
 * when their duration has passed.
 */
import * as THREE from 'three';
import {
  EVENT_CAT,
  EVENT_LIGHTNING,
  EVENT_STRIDE,
  EVENT_UFO,
  type FrameContext,
  type Theme,
} from '../../contract';
import { clamp, getRadialTexture, hash01, scratch, shadedBoxGeometry, withVertexColors } from './util';

const MAX_ACTORS = 12;
const MAX_UFOS = 4;
const MAX_CATS = 4;
const MAX_BOLTS = 4;
const BOLT_SEGMENTS = 10;
const MAX_BOLT_VERTS = MAX_BOLTS * BOLT_SEGMENTS * 2;

interface Actor {
  kind: number;
  start: number;
  duration: number;
  p0: number;
  p1: number;
  p2: number;
  p3: number;
  p4: number;
  p5: number;
  p6: number;
}

export interface EggSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  dispose(): void;
}

export function createEggSystem(): EggSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-eggs';

  // --- UFO -----------------------------------------------------------------
  const discGeo = new THREE.CylinderGeometry(1.5, 1.05, 0.42, 16, 1);
  withVertexColors(discGeo);
  const domeGeo = new THREE.SphereGeometry(0.78, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  withVertexColors(domeGeo);
  const rimGeo = new THREE.TorusGeometry(1.52, 0.07, 6, 24);
  rimGeo.rotateX(Math.PI / 2);
  withVertexColors(rimGeo);
  const beamGeo = new THREE.ConeGeometry(1, 1, 16, 1, true);
  beamGeo.translate(0, -0.5, 0);
  // Vertical gradient: bright at the top, fading towards the ground.
  {
    const pos = beamGeo.attributes.position;
    const colors = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(-pos.getY(i), 0, 1);
      colors[i * 4] = 1;
      colors[i * 4 + 1] = 1;
      colors[i * 4 + 2] = 1;
      colors[i * 4 + 3] = 0.5 * (1 - t) * (1 - t);
    }
    beamGeo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  }

  const discMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x1b1f29, fog: true });
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const rimMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const beamMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });

  const ufoDisc = new THREE.InstancedMesh(discGeo, discMat, MAX_UFOS);
  const ufoDome = new THREE.InstancedMesh(domeGeo, domeMat, MAX_UFOS);
  const ufoRim = new THREE.InstancedMesh(rimGeo, rimMat, MAX_UFOS);
  const ufoBeam = new THREE.InstancedMesh(beamGeo, beamMat, MAX_UFOS);

  // --- cat -----------------------------------------------------------------
  const catBodyGeo = shadedBoxGeometry();
  const catHeadGeo = shadedBoxGeometry();
  const catTailGeo = shadedBoxGeometry();
  const catEyeGeo = withVertexColors(shadedBoxGeometry());
  const catMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x0d0f15, fog: true });
  const catHeadMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x12141b, fog: true });
  const catTailMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x0b0d12, fog: true });
  const catEyeMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const catBody = new THREE.InstancedMesh(catBodyGeo, catMat, MAX_CATS);
  const catHead = new THREE.InstancedMesh(catHeadGeo, catHeadMat, MAX_CATS);
  const catTail = new THREE.InstancedMesh(catTailGeo, catTailMat, MAX_CATS);
  const catEyes = new THREE.InstancedMesh(catEyeGeo, catEyeMat, MAX_CATS * 2);

  // --- lightning -----------------------------------------------------------
  const boltGeo = new THREE.BufferGeometry();
  const boltPositions = new Float32Array(MAX_BOLT_VERTS * 3);
  const boltColors = new Float32Array(MAX_BOLT_VERTS * 4);
  const boltPosAttr = new THREE.BufferAttribute(boltPositions, 3);
  const boltColorAttr = new THREE.BufferAttribute(boltColors, 4);
  boltPosAttr.setUsage(THREE.DynamicDrawUsage);
  boltColorAttr.setUsage(THREE.DynamicDrawUsage);
  boltGeo.setAttribute('position', boltPosAttr);
  boltGeo.setAttribute('color', boltColorAttr);
  boltGeo.setDrawRange(0, 0);
  const boltMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const boltMesh = new THREE.LineSegments(boltGeo, boltMat);
  boltMesh.frustumCulled = false;
  boltMesh.renderOrder = 5;
  group.add(boltMesh);

  const flashGeo = new THREE.PlaneGeometry(1, 1);
  flashGeo.rotateX(-Math.PI / 2);
  withVertexColors(flashGeo);
  const flashMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: getRadialTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, MAX_BOLTS);
  flashMesh.renderOrder = 5;

  const meshes = [
    ufoDisc,
    ufoDome,
    ufoRim,
    ufoBeam,
    catBody,
    catHead,
    catTail,
    catEyes,
    flashMesh,
  ];
  for (const mesh of meshes) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor!.needsUpdate = true;
    group.add(mesh);
  }

  const actors: Actor[] = [];
  const rollQuat = new THREE.Quaternion();
  const rollAxis = new THREE.Vector3(1, 0, 0);
  let themeKey = '';
  let neon = new THREE.Color(0.4, 1, 0.9);

  function refreshTheme(theme: Theme): void {
    if (theme.id === themeKey) return;
    themeKey = theme.id;
    neon = new THREE.Color(theme.neon[0 % theme.neon.length]);
  }

  function spawn(kind: number, p: number[], now: number): void {
    if (actors.length >= MAX_ACTORS) actors.shift();
    actors.push({
      kind,
      start: now,
      duration: 1,
      p0: p[0],
      p1: p[1],
      p2: p[2],
      p3: p[3],
      p4: p[4],
      p5: p[5],
      p6: p[6],
    });
  }

  function update(ctx: FrameContext): void {
    refreshTheme(ctx.theme);
    const now = ctx.env.simTime;

    // --- consume the (single frame) event queue --------------------------
    const events = ctx.sim.events;
    for (let i = 0; i < ctx.sim.eventCount; i++) {
      const o = i * EVENT_STRIDE;
      const kind = Math.round(events[o]);
      if (kind === EVENT_UFO) {
        spawn(kind, [
          events[o + 1],
          events[o + 2],
          events[o + 3],
          events[o + 4],
          events[o + 5],
          events[o + 6],
          events[o + 7],
        ], now);
      } else if (kind === EVENT_CAT) {
        spawn(kind, [
          events[o + 1],
          events[o + 2],
          events[o + 3],
          events[o + 4],
          events[o + 5],
          events[o + 6],
          events[o + 7],
        ], now);
      } else if (kind === EVENT_LIGHTNING) {
        spawn(kind, [
          events[o + 1],
          events[o + 2],
          events[o + 3],
          events[o + 4],
          events[o + 5],
          events[o + 6],
          events[o + 7],
        ], now);
      }
      // EVENT_NEON_FLASH / EVENT_BLACKOUT need no geometry.
    }

    // --- retire finished actors ------------------------------------------
    for (let i = actors.length - 1; i >= 0; i--) {
      const a = actors[i];
      const dur = a.kind === EVENT_UFO ? a.p5 : a.kind === EVENT_CAT ? a.p4 : a.p3;
      a.duration = dur > 0.01 ? dur : 0.35;
      if (now - a.start >= a.duration) actors.splice(i, 1);
    }

    let nUfo = 0;
    let nCat = 0;
    let nEye = 0;
    let boltVerts = 0;
    let nFlash = 0;

    for (const a of actors) {
      const t = clamp((now - a.start) / a.duration, 0, 1);
      if (a.kind === EVENT_UFO && nUfo < MAX_UFOS) {
        const x = a.p0 + (a.p3 - a.p0) * t;
        const z = a.p2 + (a.p4 - a.p2) * t;
        const y = a.p1 + Math.sin(t * Math.PI * 3) * 1.3;
        const spin = t * 5.0;
        scratch.quat.setFromAxisAngle(scratch.up, spin);

        scratch.pos.set(x, y, z);
        scratch.scale.set(1, 1, 1);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        ufoDisc.setMatrixAt(nUfo, scratch.mat);
        ufoDisc.setColorAt(nUfo, scratch.color.setRGB(1, 1, 1));

        scratch.pos.set(x, y + 0.2, z);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        ufoDome.setMatrixAt(nUfo, scratch.mat);
        ufoDome.setColorAt(nUfo, scratch.color.setRGB(0.35, 1.5, 1.2));

        scratch.pos.set(x, y - 0.1, z);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        ufoRim.setMatrixAt(nUfo, scratch.mat);
        ufoRim.setColorAt(nUfo, scratch.color.setRGB(neon.r * 2.4, neon.g * 2.4, neon.b * 2.4));

        const beamH = Math.max(2, y);
        scratch.pos.set(x, y - 0.2, z);
        scratch.scale.set(2.6, beamH, 2.6);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        ufoBeam.setMatrixAt(nUfo, scratch.mat);
        ufoBeam.setColorAt(nUfo, scratch.color.setRGB(0.5, 1.2, 1.0));
        nUfo++;
      } else if (a.kind === EVENT_CAT && nCat < MAX_CATS) {
        const x = a.p0 + (a.p2 - a.p0) * t;
        const z = a.p1 + (a.p3 - a.p1) * t;
        const dx = a.p2 - a.p0;
        const dz = a.p3 - a.p1;
        const heading = Math.atan2(dz, dx);
        const run = t * a.duration * 13;
        const bob = Math.abs(Math.sin(run)) * 0.07;
        const roll = Math.sin(run) * 0.16;
        scratch.quat.setFromAxisAngle(scratch.up, -heading);
        rollQuat.setFromAxisAngle(rollAxis, roll);
        scratch.quat2.multiplyQuaternions(scratch.quat, rollQuat);

        scratch.pos.set(x, 0.2 + bob, z);
        scratch.scale.set(0.62, 0.26, 0.22);
        scratch.mat.compose(scratch.pos, scratch.quat2, scratch.scale);
        catBody.setMatrixAt(nCat, scratch.mat);
        catBody.setColorAt(nCat, scratch.color.setRGB(1, 1, 1));

        scratch.pos.set(x + Math.cos(heading) * 0.36, 0.3 + bob, z + Math.sin(heading) * 0.36);
        scratch.scale.set(0.22, 0.2, 0.2);
        scratch.mat.compose(scratch.pos, scratch.quat2, scratch.scale);
        catHead.setMatrixAt(nCat, scratch.mat);
        catHead.setColorAt(nCat, scratch.color.setRGB(1, 1, 1));

        scratch.pos.set(x - Math.cos(heading) * 0.36, 0.34 + bob, z - Math.sin(heading) * 0.36);
        scratch.scale.set(0.34, 0.07, 0.07);
        rollQuat.setFromAxisAngle(rollAxis, -0.9);
        scratch.quat2.multiplyQuaternions(scratch.quat, rollQuat);
        scratch.mat.compose(scratch.pos, scratch.quat2, scratch.scale);
        catTail.setMatrixAt(nCat, scratch.mat);
        catTail.setColorAt(nCat, scratch.color.setRGB(1, 1, 1));

        // two glowing eyes so the silhouette reads at night
        for (let e = 0; e < 2; e++) {
          const side = e === 0 ? 0.06 : -0.06;
          scratch.pos.set(
            x + Math.cos(heading) * 0.44 - Math.sin(heading) * side,
            0.33 + bob,
            z + Math.sin(heading) * 0.44 + Math.cos(heading) * side,
          );
          scratch.scale.set(0.06, 0.05, 0.04);
          scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
          catEyes.setMatrixAt(nEye, scratch.mat);
          catEyes.setColorAt(nEye, scratch.color.setRGB(2.6, 2.4, 0.6));
          nEye++;
        }
        nCat++;
      } else if (a.kind === EVENT_LIGHTNING && nFlash < MAX_BOLTS) {
        const intensity = clamp(a.p0, 0.2, 1.5);
        const x = a.p1;
        const z = a.p2;
        const flicker = 0.55 + 0.45 * Math.sin(now * 90 + a.p0 * 13);
        const alpha = intensity * flicker * (1 - t) * (1 - t);
        let vx = x;
        let vy = 42;
        let vz = z;
        for (let s = 0; s < BOLT_SEGMENTS && boltVerts < MAX_BOLT_VERTS - 2; s++) {
          const f = (s + 1) / BOLT_SEGMENTS;
          const jitterX = (hash01(a.p3 * 7919 + s * 131) - 0.5) * 3.4 * (1 - f * 0.6);
          const jitterZ = (hash01(a.p3 * 104729 + s * 17) - 0.5) * 3.4 * (1 - f * 0.6);
          const nx = x + jitterX;
          const ny = 42 * (1 - f);
          const nz = z + jitterZ;
          const p = boltVerts * 3;
          boltPositions[p] = vx;
          boltPositions[p + 1] = vy;
          boltPositions[p + 2] = vz;
          boltPositions[p + 3] = nx;
          boltPositions[p + 4] = ny;
          boltPositions[p + 5] = nz;
          for (let k = 0; k < 2; k++) {
            const c = (boltVerts + k) * 4;
            boltColors[c] = 0.8;
            boltColors[c + 1] = 0.9;
            boltColors[c + 2] = 1;
            boltColors[c + 3] = alpha;
          }
          boltVerts += 2;
          vx = nx;
          vy = ny;
          vz = nz;
        }
        // ground flash
        scratch.quat.setFromAxisAngle(scratch.up, 0);
        scratch.pos.set(x, 0.06, z);
        const size = 7 + (1 - t) * 5;
        scratch.scale.set(size, 1, size);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        flashMesh.setMatrixAt(nFlash, scratch.mat);
        flashMesh.setColorAt(nFlash, scratch.color.setRGB(alpha * 0.9, alpha * 0.95, alpha));
        nFlash++;
      }
    }

    ufoDisc.count = nUfo;
    ufoDome.count = nUfo;
    ufoRim.count = nUfo;
    ufoBeam.count = nUfo;
    catBody.count = nCat;
    catHead.count = nCat;
    catTail.count = nCat;
    catEyes.count = nEye;
    flashMesh.count = nFlash;
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    boltGeo.setDrawRange(0, boltVerts);
    boltPosAttr.needsUpdate = true;
    boltColorAttr.needsUpdate = true;
  }

  function dispose(): void {
    for (const mesh of meshes) {
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    boltGeo.dispose();
    boltMat.dispose();
  }

  return { group, update, dispose };
}
