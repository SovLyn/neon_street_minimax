/**
 * Render module entry point (T3).
 *
 * Owns the render pipeline (planar reflections + bloom / chromatic aberration /
 * film grain / ACES output), the reflective surfaces (canal water and wet road)
 * and the camera rig. The public shapes match `docs/CONTRACT.md` §6.
 */
export type {
  CameraRig,
  PlanarReflectionTarget,
  ReflectionRegistry,
  ReflectiveSurfaces,
  RenderHost,
  RenderPipeline,
  RenderPipelineReflections,
} from './types';
export { createRenderPipeline } from './pipeline';
export { createReflectiveSurfaces } from './surfaces';
export { createCameraRig } from './camera';
