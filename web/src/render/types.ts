/**
 * Types of the render module (`web/src/render/**`).
 *
 * The public shapes mirror `docs/CONTRACT.md` §6 exactly. Everything below
 * `PlanarReflectionTarget` is an internal extension used to wire the
 * reflective surfaces to the pipeline; it never leaks into `app.ts`.
 */
import type * as THREE from 'three';
import type {
  FrameContext,
  Layout,
  QualitySettings,
  RebuildableSceneModule,
  Theme,
} from '../contract';

export interface RenderHost {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  layout: Layout;
  getTheme(): Theme;
}

export interface RenderPipeline {
  /** Reflection passes + scene + post-processing. */
  render(ctx: FrameContext): void;
  resize(width: number, height: number): void;
  setQuality(q: QualitySettings): void;
  /** Re-derive plane extents / reflection cameras from a new layout. */
  rebuild(layout: Layout): void;
  dispose(): void;
}

export interface ReflectiveSurfaces extends RebuildableSceneModule {}

export interface CameraRig {
  camera: THREE.PerspectiveCamera;
  /** Orbit target; also the rain volume focus. */
  readonly target: THREE.Vector3;
  update(dt: number, time: number): void;
  setAutoOrbit(on: boolean): void;
  resize(aspect: number): void;
  /** Re-derive limits / default framing from a newly generated layout. */
  rebuild(layout: Layout): void;
  reset(): void;
  dispose(): void;
}

/**
 * A horizontal mirror plane that the pipeline renders a reflection pass for.
 *
 * `apply` is called on every frame with the freshly rendered texture (or
 * `null` when the pass was skipped, so the surface can fall back to a flat
 * approximation). `object` is hidden while its own pass renders.
 */
export interface PlanarReflectionTarget {
  /** The mesh (or group) that must not appear in its own reflection. */
  object: THREE.Object3D;
  /** World-space Y of the mirror plane. */
  readonly mirrorY: number;
  /** False → no pass this frame (e.g. a dry road). */
  isActive(ctx: FrameContext): boolean;
  /** Hand over this frame's reflection texture and its projection matrix. */
  apply(texture: THREE.Texture | null, textureMatrix: THREE.Matrix4): void;
}

/** Internal surface of the pipeline the reflective surfaces talk to. */
export interface ReflectionRegistry {
  addReflection(target: PlanarReflectionTarget): void;
  removeReflection(target: PlanarReflectionTarget): void;
  /** Diagnostics for QA screenshots: passes actually rendered last frame. */
  readonly reflectionStats: { planes: number; rendered: number; width: number; height: number };
}

export interface RenderPipelineReflections extends RenderPipeline, ReflectionRegistry {}

/** Narrow the contract interface to the registry without using `any`. */
export function getReflectionRegistry(pipeline: RenderPipeline): ReflectionRegistry | null {
  const candidate = pipeline as Partial<ReflectionRegistry>;
  return typeof candidate.addReflection === 'function' &&
    typeof candidate.removeReflection === 'function'
    ? (pipeline as RenderPipelineReflections)
    : null;
}
