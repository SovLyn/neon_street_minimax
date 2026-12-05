/**
 * Vehicles: low-poly bodies (sedan / van / truck / taxi), emissive head and
 * tail lights and a soft additive light pool on the road.
 *
 * Every part is an `InstancedMesh`; no per-car `Object3D` is created and the
 * instance buffers are rewritten in place every frame.
 */
import * as THREE from 'three';
import {
  CAR_BRAKE,
  CAR_HEADING,
  CAR_HEIGHT,
  CAR_KIND,
  CAR_LENGTH,
  CAR_STRIDE,
  CAR_TINT,
  CAR_WIDTH,
  CAR_X,
  CAR_Z,
  MAX_CARS,
  type FrameContext,
  type Theme,
} from '../../contract';
import { clamp, getRadialTexture, scratch, shadedBoxGeometry, withVertexColors } from './util';

const KIND_SEDAN = 0;
const KIND_VAN = 1;
const KIND_TRUCK = 2;
const KIND_TAXI = 3;

const MAX_WHEELS = MAX_CARS * 4;
const MAX_LAMPS = MAX_CARS * 2;

/** Per-tint body colours, refreshed whenever the theme changes. */
const bodyColors: THREE.Color[] = [];
const accentColors: THREE.Color[] = [];
let themeKey = '';

function refreshTheme(theme: Theme): void {
  const key = theme.id;
  if (key === themeKey) return;
  themeKey = key;
  bodyColors.length = 0;
  accentColors.length = 0;
  for (let i = 0; i < 6; i++) {
    const facade = new THREE.Color(theme.building[i % theme.building.length]);
    const neon = new THREE.Color(theme.neon[i % theme.neon.length]);
    // Mostly dark so the lights read, but tinted by the theme.
    const body = facade.clone().lerp(neon, 0.22).multiplyScalar(0.34);
    bodyColors.push(body);
    accentColors.push(neon.clone());
  }
}

export interface CarSystem {
  group: THREE.Group;
  update(ctx: FrameContext): void;
  dispose(): void;
}

interface CarParts {
  body: THREE.InstancedMesh;
  upper: THREE.InstancedMesh;
  cargo: THREE.InstancedMesh;
  wheel: THREE.InstancedMesh;
  head: THREE.InstancedMesh;
  tail: THREE.InstancedMesh;
  pool: THREE.InstancedMesh;
  taxi: THREE.InstancedMesh;
}

function makeInstanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  // Allocate the instance colour buffer up front.
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.instanceColor!.needsUpdate = true;
  return mesh;
}

export function createCarSystem(): CarSystem {
  const group = new THREE.Group();
  group.name = 'dynamic-cars';

  const bodyGeo = shadedBoxGeometry();
  const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.5, 6, 1);
  wheelGeo.rotateX(Math.PI / 2); // axle along local Z
  withVertexColors(wheelGeo);
  const lampGeo = withVertexColors(shadedBoxGeometry());
  const poolGeo = new THREE.PlaneGeometry(1, 1);
  poolGeo.rotateX(-Math.PI / 2); // lies flat, long axis along local X
  withVertexColors(poolGeo);

  const bodyMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  const wheelMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x0a0b10, fog: true });
  const headMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const tailMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });
  const poolMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: getRadialTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const taxiMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: true });

  const parts: CarParts = {
    body: makeInstanced(bodyGeo, bodyMat, MAX_CARS),
    upper: makeInstanced(bodyGeo, bodyMat, MAX_CARS),
    cargo: makeInstanced(bodyGeo, bodyMat, MAX_CARS),
    wheel: makeInstanced(wheelGeo, wheelMat, MAX_WHEELS),
    head: makeInstanced(lampGeo, headMat, MAX_LAMPS),
    tail: makeInstanced(lampGeo, tailMat, MAX_LAMPS),
    pool: makeInstanced(poolGeo, poolMat, MAX_CARS),
    taxi: makeInstanced(lampGeo, taxiMat, MAX_CARS),
  };
  parts.pool.renderOrder = 2;
  for (const mesh of Object.values(parts)) group.add(mesh);

  function update(ctx: FrameContext): void {
    refreshTheme(ctx.theme);
    const cars = ctx.sim.cars;
    const count = Math.min(ctx.sim.carCount, MAX_CARS);
    const night = ctx.env.neonLevel;

    let nBody = 0;
    let nUpper = 0;
    let nCargo = 0;
    let nWheel = 0;
    let nHead = 0;
    let nTail = 0;
    let nPool = 0;
    let nTaxi = 0;

    for (let i = 0; i < count; i++) {
      const o = i * CAR_STRIDE;
      const x = cars[o + CAR_X];
      const z = cars[o + CAR_Z];
      const heading = cars[o + CAR_HEADING];
      const length = Math.max(1, cars[o + CAR_LENGTH]);
      const width = Math.max(1, cars[o + CAR_WIDTH]);
      const height = Math.max(0.6, cars[o + CAR_HEIGHT]);
      const kind = Math.round(cars[o + CAR_KIND]);
      const tint = Math.abs(Math.round(cars[o + CAR_TINT])) % 6;
      const brake = cars[o + CAR_BRAKE];

      const ch = Math.cos(heading);
      const sh = Math.sin(heading);
      // Local -> world for a yaw of -heading (front = local +X).
      const wx = (lx: number, lz: number): number => x + lx * ch - lz * sh;
      const wz = (lx: number, lz: number): number => z + lx * sh + lz * ch;

      const wheelR = clamp(height * 0.17, 0.22, 0.42);
      const chassisBottom = wheelR * 0.55;
      const bodyH = height * (kind === KIND_TRUCK ? 0.2 : 0.42);
      const bodyTop = chassisBottom + bodyH;
      const bodyY = chassisBottom + bodyH * 0.5;

      scratch.quat.setFromAxisAngle(scratch.up, -heading);

      // --- chassis ---------------------------------------------------------
      scratch.pos.set(x, bodyY, z);
      scratch.scale.set(length * 0.98, bodyH, width);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      parts.body.setMatrixAt(nBody, scratch.mat);
      parts.body.setColorAt(nBody, bodyColors[tint]);
      nBody++;

      // --- cabin / roof box ------------------------------------------------
      let upperLen: number;
      let upperH: number;
      let upperWid: number;
      let upperX: number;
      if (kind === KIND_TRUCK) {
        upperLen = length * 0.24;
        upperH = height * 0.4;
        upperWid = width * 0.96;
        upperX = length * 0.36;
      } else if (kind === KIND_VAN) {
        upperLen = length * 0.94;
        upperH = Math.max(0.2, height - bodyTop - 0.08);
        upperWid = width * 0.97;
        upperX = -length * 0.02;
      } else {
        upperLen = length * 0.52;
        upperH = Math.max(0.15, height - bodyTop);
        upperWid = width * 0.88;
        upperX = -length * 0.04;
      }
      scratch.pos.set(wx(upperX, 0), bodyTop + upperH * 0.5, wz(upperX, 0));
      scratch.scale.set(upperLen, upperH, upperWid);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      parts.upper.setMatrixAt(nUpper, scratch.mat);
      parts.upper.setColorAt(nUpper, bodyColors[tint]);
      nUpper++;

      // --- truck cargo box -------------------------------------------------
      if (kind === KIND_TRUCK) {
        const cargoH = Math.max(0.3, height * 0.62);
        const cargoX = -length * 0.1;
        scratch.pos.set(wx(cargoX, 0), bodyTop + cargoH * 0.5, wz(cargoX, 0));
        scratch.scale.set(length * 0.7, cargoH, width);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        parts.cargo.setMatrixAt(nCargo, scratch.mat);
        parts.cargo.setColorAt(nCargo, bodyColors[tint]);
        nCargo++;
      }

      // --- wheels ----------------------------------------------------------
      const wheelX = length * 0.31;
      const wheelZ = width * 0.46;
      const wheelW = clamp(width * 0.14, 0.14, 0.3);
      for (let w = 0; w < 4; w++) {
        const sx = w === 0 || w === 3 ? wheelX : -wheelX;
        const sz = w < 2 ? wheelZ : -wheelZ;
        scratch.pos.set(wx(sx, sz), wheelR, wz(sx, sz));
        scratch.scale.set(wheelR * 2, wheelW, wheelR * 2);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        parts.wheel.setMatrixAt(nWheel, scratch.mat);
        nWheel++;
      }

      // --- head lights (white, forward) ------------------------------------
      const lampY = bodyTop - bodyH * 0.22;
      const lampZ = width * 0.33;
      const headX = length * 0.5 - 0.06;
      for (let s = 0; s < 2; s++) {
        const sz = s === 0 ? lampZ : -lampZ;
        scratch.pos.set(wx(headX, sz), lampY, wz(headX, sz));
        scratch.scale.set(0.1, 0.17, 0.28);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        parts.head.setMatrixAt(nHead, scratch.mat);
        parts.head.setColorAt(nHead, scratch.color.setRGB(2.6, 2.5, 2.3));
        nHead++;
      }

      // --- tail lights (red, rear, brighter while braking) -----------------
      const tailX = -length * 0.5 + 0.06;
      const braking = brake > 0.5;
      for (let s = 0; s < 2; s++) {
        const sz = s === 0 ? lampZ : -lampZ;
        scratch.pos.set(wx(tailX, sz), lampY, wz(tailX, sz));
        scratch.scale.set(0.1, 0.17, 0.26);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        parts.tail.setMatrixAt(nTail, scratch.mat);
        if (braking) scratch.color.setRGB(3.4, 0.12, 0.08);
        else scratch.color.setRGB(0.9, 0.05, 0.03);
        parts.tail.setColorAt(nTail, scratch.color);
        nTail++;
      }

      // --- soft light pool on the road ahead -------------------------------
      const poolX = length * 0.5 + 2.4;
      scratch.pos.set(wx(poolX, 0), 0.025, wz(poolX, 0));
      scratch.scale.set(6.5, 1, width * 3.2);
      scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
      parts.pool.setMatrixAt(nPool, scratch.mat);
      const poolStrength = 0.35 + 0.65 * night;
      parts.pool.setColorAt(nPool, scratch.color.setRGB(poolStrength, poolStrength * 0.96, poolStrength * 0.82));
      nPool++;

      // --- taxi roof sign --------------------------------------------------
      if (kind === KIND_TAXI) {
        const roofY = bodyTop + upperH + 0.06;
        scratch.pos.set(wx(upperX, 0), roofY, wz(upperX, 0));
        scratch.scale.set(0.5, 0.16, 0.24);
        scratch.mat.compose(scratch.pos, scratch.quat, scratch.scale);
        parts.taxi.setMatrixAt(nTaxi, scratch.mat);
        const accent = accentColors[tint];
        parts.taxi.setColorAt(nTaxi, scratch.color.setRGB(accent.r * 2.2, accent.g * 2.2, accent.b * 2.2));
        nTaxi++;
      }
    }

    parts.body.count = nBody;
    parts.upper.count = nUpper;
    parts.cargo.count = nCargo;
    parts.wheel.count = nWheel;
    parts.head.count = nHead;
    parts.tail.count = nTail;
    parts.pool.count = nPool;
    parts.taxi.count = nTaxi;

    for (const mesh of Object.values(parts)) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose(): void {
    for (const mesh of Object.values(parts)) {
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }

  return { group, update, dispose };
}
