/**
 * Render pipeline (planar reflections, bloom, chromatic aberration, grain),
 * reflective surfaces (canal water + wet road overlay) and the camera rig.
 * Owned by the render agent.
 *
 * This file is a stub: plain forward rendering, no reflections, no
 * post-processing, static camera.
 */
import * as THREE from 'three';
import type {
  FrameContext,
  Layout,
  Pickable,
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

export function createRenderPipeline(host: RenderHost): RenderPipeline {
  return {
    render(_ctx: FrameContext): void {
      host.renderer.render(host.scene, host.camera);
    },
    resize(width: number, height: number): void {
      host.renderer.setSize(width, height, false);
    },
    setQuality(_q: QualitySettings): void {
      /* stub */
    },
    rebuild(layout: Layout): void {
      host.layout = layout;
    },
    dispose(): void {
      /* stub */
    },
  };
}

export function createReflectiveSurfaces(
  host: RenderHost,
  _pipeline: RenderPipeline,
): ReflectiveSurfaces {
  const group = new THREE.Group();
  group.name = 'reflective-surfaces-stub';
  host.scene.add(group);
  const pickables: Pickable[] = [];
  return {
    group,
    pickables,
    update(_ctx: FrameContext): void {
      /* stub */
    },
    rebuild(layout: Layout): void {
      host.layout = layout;
    },
    dispose(): void {
      host.scene.remove(group);
    },
  };
}

export function createCameraRig(canvas: HTMLCanvasElement, layout: Layout): CameraRig {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 600);
  const target = new THREE.Vector3(0, 7, -6);
  camera.position.set(8, 13, 44);
  camera.lookAt(target);
  void canvas;
  void layout;
  return {
    camera,
    target,
    update(_dt: number, _time: number): void {
      camera.lookAt(target);
    },
    setAutoOrbit(_on: boolean): void {
      /* stub */
    },
    resize(aspect: number): void {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    },
    rebuild(_layout: Layout): void {
      /* stub */
    },
    reset(): void {
      camera.position.set(8, 13, 44);
      camera.lookAt(target);
    },
    dispose(): void {
      /* stub */
    },
  };
}
