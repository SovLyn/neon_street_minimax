/**
 * Camera rig: OrbitControls with ground/bounds clamps plus a slow automatic
 * orbit for attract mode.
 *
 * The rig owns the single `THREE.PerspectiveCamera` that is also handed to the
 * render pipeline and the picker, so every change lands on the live object.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Layout } from '../contract';
import type { CameraRig } from './types';

/** Default framing from the contract (§1): near bank, looking at the street. */
const DEFAULT_POSITION = new THREE.Vector3(8, 13, 44);
const DEFAULT_TARGET = new THREE.Vector3(0, 7, -6);

const MIN_DISTANCE = 12;
const MAX_DISTANCE = 90;
/** Stay a little away from straight up / straight down. */
const MIN_POLAR = 0.18;
const MAX_POLAR = Math.PI * 0.5 - 0.1; // ~84°: the camera never dips below the target
/** Auto orbit resumes this many seconds after the last user interaction. */
const AUTO_RESUME_DELAY = 2.5;
/** Full revolution time for auto orbit (seconds). */
const AUTO_PERIOD = 150;

export function createCameraRig(canvas: HTMLCanvasElement, layout: Layout): CameraRig {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 900);
  camera.position.copy(DEFAULT_POSITION);

  const target = DEFAULT_TARGET.clone();
  camera.lookAt(target);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = true;
  controls.screenSpacePanning = false;
  controls.panSpeed = 0.5;
  controls.zoomSpeed = 0.9;
  controls.rotateSpeed = 0.75;
  controls.minDistance = MIN_DISTANCE;
  controls.maxDistance = MAX_DISTANCE;
  controls.minPolarAngle = MIN_POLAR;
  controls.maxPolarAngle = MAX_POLAR;
  controls.target.copy(target);
  controls.update();

  // ---- layout derived limits ----------------------------------------------
  const bounds = { minX: -130, maxX: 130, minZ: -70, maxZ: 46 };

  function applyLayout(next: Layout): void {
    const b = next.bounds;
    bounds.minX = Number.isFinite(b.minX) ? b.minX : -130;
    bounds.maxX = Number.isFinite(b.maxX) ? b.maxX : 130;
    bounds.minZ = Number.isFinite(b.minZ) ? b.minZ : -70;
    bounds.maxZ = Number.isFinite(b.maxZ) ? b.maxZ : 46;
  }
  applyLayout(layout);

  const clampTarget = (v: THREE.Vector3): void => {
    // Keep the orbit target inside the block so the camera cannot fly away.
    const inset = 8;
    const minX = Math.min(bounds.minX + inset, 0);
    const maxX = Math.max(bounds.maxX - inset, 0);
    const minZ = Math.min(bounds.minZ + inset, 0);
    const maxZ = Math.max(bounds.maxZ - inset, 0);
    v.x = THREE.MathUtils.clamp(v.x, minX, maxX);
    v.z = THREE.MathUtils.clamp(v.z, minZ, maxZ);
    v.y = THREE.MathUtils.clamp(v.y, 1.0, 26);
  };

  // ---- auto orbit ----------------------------------------------------------
  let autoOrbit = false;
  let lastInput = -1e9;
  let autoPhase = 0; // radians of accumulated automatic azimuth

  const onStart = (): void => {
    lastInput = performance.now() / 1000;
  };
  controls.addEventListener('start', onStart);

  const spherical = new THREE.Spherical();
  const offset = new THREE.Vector3();

  function applyAutoOrbit(dt: number, time: number): void {
    const now = Math.max(time, performance.now() / 1000);
    if (now - lastInput < AUTO_RESUME_DELAY) return;
    offset.copy(camera.position).sub(controls.target);
    spherical.setFromVector3(offset);
    autoPhase += (Math.PI * 2 * dt) / AUTO_PERIOD;
    spherical.theta += (Math.PI * 2 * dt) / AUTO_PERIOD;
    // gentle elevation breathing, clamped inside the polar limits
    const breathe = Math.sin(autoPhase * 2.2 + time * 0.11) * 0.09;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + breathe * dt, MIN_POLAR, MAX_POLAR);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, MIN_DISTANCE, MAX_DISTANCE);
    offset.setFromSpherical(spherical);
    camera.position.copy(controls.target).add(offset);
  }

  function enforceLimits(): void {
    clampTarget(controls.target);
    target.copy(controls.target);
    // Distance and polar limits again, in case the target clamp pulled the
    // camera somewhere the controls would not have allowed.
    offset.copy(camera.position).sub(controls.target);
    spherical.setFromVector3(offset);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, MIN_DISTANCE, MAX_DISTANCE);
    spherical.phi = THREE.MathUtils.clamp(spherical.phi, MIN_POLAR, MAX_POLAR);
    spherical.makeSafe();
    offset.setFromSpherical(spherical);
    camera.position.copy(controls.target).add(offset);
    // Never below the quay, whatever the maths said.
    if (camera.position.y < 0.8) camera.position.y = 0.8;
    camera.lookAt(controls.target);
  }

  return {
    camera,
    target,
    update(dt: number, time: number): void {
      const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
      if (autoOrbit) applyAutoOrbit(step, time);
      controls.update(step);
      enforceLimits();
    },
    setAutoOrbit(on: boolean): void {
      autoOrbit = on;
      if (on) lastInput = -1e9;
    },
    resize(aspect: number): void {
      const safe = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
      camera.aspect = safe;
      camera.updateProjectionMatrix();
    },
    rebuild(next: Layout): void {
      applyLayout(next);
      controls.reset();
      camera.position.copy(DEFAULT_POSITION);
      controls.target.copy(DEFAULT_TARGET);
      clampTarget(controls.target);
      camera.lookAt(controls.target);
      controls.update();
      target.copy(controls.target);
      autoPhase = 0;
    },
    reset(): void {
      controls.reset();
      camera.position.copy(DEFAULT_POSITION);
      controls.target.copy(DEFAULT_TARGET);
      clampTarget(controls.target);
      camera.lookAt(controls.target);
      controls.update();
      target.copy(controls.target);
      autoPhase = 0;
      lastInput = performance.now() / 1000;
    },
    dispose(): void {
      controls.removeEventListener('start', onStart);
      controls.dispose();
    },
  };
}
