/**
 * Render pipeline: planar reflections, then the main scene through an
 * `EffectComposer` (bloom → chromatic aberration → film grain → output).
 *
 * Pass order per frame:
 *   1. one mirrored-camera render per registered mirror plane, at half the
 *      drawing-buffer resolution, with an oblique near plane so nothing below
 *      the mirror leaks into the reflection;
 *   2. RenderPass → UnrealBloomPass → chromatic → grain → OutputPass (ACES +
 *      sRGB, both taken from the renderer by `OutputPass`).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { FrameContext, QualitySettings } from '../contract';
import { ChromaticAberrationShader, FilmGrainShader } from './shaders';
import type {
  PlanarReflectionTarget,
  RenderHost,
  RenderPipelineReflections,
} from './types';

/** Reflection render targets run at half the main drawing buffer (§8). */
const REFLECTION_SCALE = 0.5;
/** Never touch a zero-sized target. */
const MIN_SIZE = 8;
/** Nudge the oblique near plane away from the mirror to hide the seam. */
const CLIP_BIAS = 0.0035;
const MAX_PLANES = 4;
/** Slider (0..2) → UnrealBloom strength; the scene is dense in HDR emitters. */
const BLOOM_GAIN = 0.13;

const DEFAULT_QUALITY: QualitySettings = {
  bloom: true,
  bloomStrength: 0.85,
  chromatic: true,
  grain: true,
  reflections: true,
  pixelRatioCap: 1.5,
};

interface ReflectionEntry {
  target: PlanarReflectionTarget;
  renderTarget: THREE.WebGLRenderTarget;
  textureMatrix: THREE.Matrix4;
}

export function createRenderPipeline(host: RenderHost): RenderPipelineReflections {
  const renderer = host.renderer;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(host.scene, host.camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.55, 0.8);
  const chromaPass = new ShaderPass(ChromaticAberrationShader);
  const grainPass = new ShaderPass(FilmGrainShader);
  const outputPass = new OutputPass();

  // UnrealBloomPass already renders its bright pass and mip chain at half the
  // size it is given, so the composer can hand it the full drawing buffer.
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(chromaPass);
  composer.addPass(grainPass);
  composer.addPass(outputPass);

  const quality: QualitySettings = { ...DEFAULT_QUALITY };
  const entries: ReflectionEntry[] = [];
  const stats = { planes: 0, rendered: 0, width: 0, height: 0 };

  let cssWidth = 0;
  let cssHeight = 0;
  let lastPixelRatio = 0;

  // ---- reflection scratch objects (never allocated per frame) --------------
  const virtualCamera = new THREE.PerspectiveCamera();
  const biasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0,
  );
  const rotationMatrix = new THREE.Matrix4();
  const forward = new THREE.Vector3();
  const upVector = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const planeNormal = new THREE.Vector3(0, 1, 0);
  const reflectorPlane = new THREE.Plane();
  const clipPlane = new THREE.Vector4();
  const qVec = new THREE.Vector4();
  const hideFlags = new Uint8Array(MAX_PLANES);

  function makeRenderTarget(): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    rt.texture.name = 'neon-reflection';
    return rt;
  }

  function reflectionSize(): { width: number; height: number } {
    const pr = renderer.getPixelRatio() || 1;
    return {
      width: Math.max(2, Math.min(1600, Math.floor(cssWidth * pr * REFLECTION_SCALE))),
      height: Math.max(2, Math.min(1200, Math.floor(cssHeight * pr * REFLECTION_SCALE))),
    };
  }

  function applySizes(): void {
    if (cssWidth < MIN_SIZE || cssHeight < MIN_SIZE) return;
    const pr = renderer.getPixelRatio() || 1;
    lastPixelRatio = pr;
    composer.setPixelRatio(pr);
    composer.setSize(cssWidth, cssHeight);
    const size = reflectionSize();
    stats.width = size.width;
    stats.height = size.height;
    for (const entry of entries) entry.renderTarget.setSize(size.width, size.height);
  }

  function applyQuality(): void {
    bloomPass.enabled = quality.bloom;
    // The scene is full of dense HDR emitters (lit windows, neon, rain), so a
    // full-strength UnrealBloom pass floods the frame with white. Keep the 0..2
    // slider range but map it onto a sane glow budget.
    bloomPass.strength = THREE.MathUtils.clamp(quality.bloomStrength, 0, 2) * BLOOM_GAIN;
    bloomPass.radius = 0.42;
    bloomPass.threshold = 1.6;
    chromaPass.enabled = quality.chromatic;
    grainPass.enabled = quality.grain;
    // Subtle by default: enough to feel like a lens, not enough to smear the
    // window grid. Both passes stay toggleable in the quality panel.
    chromaPass.uniforms.amount.value = 0.45;
    grainPass.uniforms.intensity.value = 0.016;
  }

  function resize(width: number, height: number): void {
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      cssWidth = Math.floor(width);
      cssHeight = Math.floor(height);
    }
    applySizes();
  }

  /**
   * Mirror the main camera across the horizontal plane `y = mirrorY`, render
   * the scene into `entry.renderTarget` and hand the texture to the surface.
   */
  function renderReflection(entry: ReflectionEntry): boolean {
    const camera = host.camera;
    const mirrorY = entry.target.mirrorY;
    camera.updateMatrixWorld();
    // Only meaningful when the eye is above the water / road.
    if (!(camera.position.y > mirrorY + 0.02)) return false;

    virtualCamera.near = camera.near;
    virtualCamera.far = camera.far;
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.position.set(
      camera.position.x,
      2 * mirrorY - camera.position.y,
      camera.position.z,
    );

    rotationMatrix.extractRotation(camera.matrixWorld);
    forward.set(0, 0, -1).applyMatrix4(rotationMatrix);
    upVector.set(0, 1, 0).applyMatrix4(rotationMatrix);
    // Mirror across a horizontal plane: only the Y component flips.
    forward.y = -forward.y;
    upVector.y = -upVector.y;
    lookAt.copy(virtualCamera.position).add(forward);
    virtualCamera.up.copy(upVector);
    virtualCamera.lookAt(lookAt);
    virtualCamera.updateMatrixWorld();
    virtualCamera.matrixWorldInverse.copy(virtualCamera.matrixWorld).invert();

    const projection = virtualCamera.projectionMatrix.copy(camera.projectionMatrix);
    // Mirrored view offsets (no-op for a symmetric frustum, correct otherwise).
    projection.elements[8] *= -1;
    projection.elements[12] *= -1;

    // World → reflection-texture matrix.
    entry.textureMatrix
      .copy(biasMatrix)
      .multiply(projection)
      .multiply(virtualCamera.matrixWorldInverse);

    // Oblique near plane in mirror space (Lengyel), so that everything below
    // the mirror plane is clipped instead of bleeding into the reflection.
    reflectorPlane.set(planeNormal, -mirrorY);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(
      reflectorPlane.normal.x,
      reflectorPlane.normal.y,
      reflectorPlane.normal.z,
      reflectorPlane.constant,
    );
    const e = projection.elements;
    qVec.set(
      (Math.sign(clipPlane.x) + e[8]) / e[0],
      (Math.sign(clipPlane.y) + e[9]) / e[5],
      -1.0,
      (1.0 + e[10]) / e[14],
    );
    const denom = clipPlane.dot(qVec);
    if (!Number.isFinite(denom) || Math.abs(denom) < 1e-6) return false;
    clipPlane.multiplyScalar(2.0 / denom);
    e[2] = clipPlane.x;
    e[6] = clipPlane.y;
    e[10] = clipPlane.z + 1.0 - CLIP_BIAS;
    e[14] = clipPlane.w;
    virtualCamera.projectionMatrixInverse.copy(projection).invert();

    // Hide every reflective surface: a mirror never reflects itself.
    for (let i = 0; i < entries.length; i++) {
      hideFlags[i] = entries[i].target.object.visible ? 1 : 0;
      entries[i].target.object.visible = false;
    }

    const previousTarget = renderer.getRenderTarget();
    const previousXr = renderer.xr.enabled;
    const previousShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(entry.renderTarget);
    renderer.state.buffers.depth.setMask(true);
    if (renderer.autoClear === false) renderer.clear();
    renderer.render(host.scene, virtualCamera);
    renderer.setRenderTarget(previousTarget);
    renderer.xr.enabled = previousXr;
    renderer.shadowMap.autoUpdate = previousShadowAutoUpdate;

    for (let i = 0; i < entries.length; i++) entries[i].target.object.visible = hideFlags[i] === 1;

    entry.target.apply(entry.renderTarget.texture, entry.textureMatrix);
    return true;
  }

  function fallbackRender(): void {
    // Canvas is not laid out yet (or hidden): a plain forward render keeps the
    // page from flashing black without ever touching a zero-sized target.
    renderer.setRenderTarget(null);
    renderer.render(host.scene, host.camera);
  }

  function render(ctx: FrameContext): void {
    if (cssWidth < MIN_SIZE || cssHeight < MIN_SIZE) {
      fallbackRender();
      return;
    }
    // Tolerate pixel-ratio changes made outside `resize` (window moved to
    // another display, browser zoom, ...).
    const pr = renderer.getPixelRatio() || 1;
    if (Math.abs(pr - lastPixelRatio) > 1e-3) applySizes();

    stats.planes = entries.length;
    stats.rendered = 0;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!quality.reflections) {
        entry.target.apply(null, entry.textureMatrix);
        continue;
      }
      let active = true;
      try {
        active = entry.target.isActive(ctx);
      } catch {
        active = false;
      }
      if (active && renderReflection(entry)) {
        stats.rendered++;
      } else {
        entry.target.apply(null, entry.textureMatrix);
      }
    }

    if (grainPass.enabled) grainPass.uniforms.time.value = ctx.time;
    composer.render(ctx.dt);
  }

  applyQuality();

  return {
    render,
    resize,
    setQuality(next: QualitySettings): void {
      quality.bloom = !!next.bloom;
      quality.bloomStrength = Number.isFinite(next.bloomStrength) ? next.bloomStrength : 0.85;
      quality.chromatic = !!next.chromatic;
      quality.grain = !!next.grain;
      quality.reflections = !!next.reflections;
      quality.pixelRatioCap = Number.isFinite(next.pixelRatioCap) ? next.pixelRatioCap : 1.5;
      applyQuality();
      applySizes();
    },
    rebuild(layout): void {
      host.layout = layout;
    },
    addReflection(target: PlanarReflectionTarget): void {
      if (entries.length >= MAX_PLANES) return;
      if (entries.some((entry) => entry.target === target)) return;
      const renderTarget = makeRenderTarget();
      const size = reflectionSize();
      renderTarget.setSize(size.width, size.height);
      entries.push({ target, renderTarget, textureMatrix: new THREE.Matrix4() });
      stats.planes = entries.length;
    },
    removeReflection(target: PlanarReflectionTarget): void {
      const index = entries.findIndex((entry) => entry.target === target);
      if (index < 0) return;
      entries[index].renderTarget.dispose();
      entries.splice(index, 1);
      stats.planes = entries.length;
    },
    reflectionStats: stats,
    dispose(): void {
      for (const entry of entries) entry.renderTarget.dispose();
      entries.length = 0;
      composer.dispose();
    },
  };
}
