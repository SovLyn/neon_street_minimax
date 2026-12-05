/**
 * Application wiring: wasm <-> scene modules <-> UI <-> input.
 *
 * Integration glue owned by the main model. Every module boundary is defined
 * in `docs/CONTRACT.md`; this file only connects them.
 */
import * as THREE from 'three';
import {
  EVENT_BLACKOUT,
  EVENT_CAT,
  EVENT_LIGHTNING,
  EVENT_NEON_FLASH,
  EVENT_STRIDE,
  EVENT_UFO,
  LAMP_STATE_STRIDE,
  SIGN_STATE_STRIDE,
  type FrameContext,
  type Layout,
  type Pickable,
  type PickKind,
  type SimSnapshot,
  type Theme,
} from './contract';
import { loadSim, type SimApi } from './wasm';
import { createStaticWorld, type StaticWorld } from './scene/world';
import { createDynamicScene, type DynamicScene } from './scene/dynamic';
import {
  createCameraRig,
  createReflectiveSurfaces,
  createRenderPipeline,
  type CameraRig,
  type ReflectiveSurfaces,
  type RenderPipeline,
} from './render';
import { createStateStore, getTheme, type AppState, type StateStore } from './state';
import { createUI, type UI } from './ui';
import { createPicker } from './input';
import { createPhotoMode, type PhotoMode } from './photo';

const EGG_TOASTS: Record<number, string> = {
  [EVENT_UFO]: 'UFO 掠过街区上空',
  [EVENT_CAT]: '一只猫窜过了街道',
  [EVENT_NEON_FLASH]: '整条街的霓虹同时闪了一下',
  [EVENT_LIGHTNING]: '闪电',
  [EVENT_BLACKOUT]: '短暂停电',
};

export interface NeonDebugApi {
  ready: boolean;
  version: string;
  getState(): {
    seed: number;
    time: number;
    weather: number;
    themeId: string;
    autoCycle: boolean;
    autoWeather: boolean;
    autoOrbit: boolean;
    paused: boolean;
    photoMode: boolean;
    fps: number;
    counts: { cars: number; peds: number; rain: number; ripples: number; signs: number; lamps: number };
  };
  getEnv(): SimSnapshot['env'];
  getSignScreenPos(id: number): { x: number; y: number; visible: boolean };
  getLampScreenPos(id: number): { x: number; y: number; visible: boolean };
  getWaterScreenPos(x: number, z: number): { x: number; y: number; visible: boolean };
  getSignIntensity(id: number): number;
  getSignGlitch(id: number): number;
  getLampOn(id: number): boolean;
  rippleCount(): number;
  capture(): string;
  setTime(hours: number): void;
  setWeather(kind: number): void;
  setTheme(id: string): void;
  setSeed(seed: number): void;
  triggerEvent(kind: number): void;
}

declare global {
  interface Window {
    __NEON__?: NeonDebugApi;
  }
}

function fail(message: string): void {
  const el = document.createElement('pre');
  el.style.cssText =
    'position:fixed;inset:0;margin:0;padding:24px;background:#0b0d16;color:#ff6b8a;font:14px/1.5 monospace;white-space:pre-wrap;z-index:9999';
  el.textContent = `霓虹街区启动失败 / failed to start\n\n${message}`;
  document.body.appendChild(el);
}

export async function bootstrap(canvas: HTMLCanvasElement): Promise<void> {
  const store: StateStore = createStateStore();
  const initial = store.get();

  let sim: SimApi;
  try {
    sim = await loadSim(initial.seed);
  } catch (err) {
    fail(String(err));
    throw err;
  }
  let layout: Layout = sim.layout;
  let theme: Theme = getTheme(initial.themeId);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, initial.quality.pixelRatioCap));

  const scene = new THREE.Scene();
  const cameraRig: CameraRig = createCameraRig(canvas, layout);
  const camera = cameraRig.camera;

  const renderHost = {
    renderer,
    canvas,
    scene,
    camera,
    layout,
    getTheme: (): Theme => theme,
  };
  const pipeline: RenderPipeline = createRenderPipeline(renderHost);
  const staticWorld: StaticWorld = createStaticWorld({ scene, layout });
  const dynamicScene: DynamicScene = createDynamicScene({ scene, layout });
  const surfaces: ReflectiveSurfaces = createReflectiveSurfaces(renderHost, pipeline);

  // push the initial state into the simulation
  sim.setTime(initial.time);
  sim.setAutoCycle(initial.autoCycle);
  sim.setWeather(initial.weather);
  sim.setAutoWeather(initial.autoWeather);
  pipeline.setQuality(initial.quality);
  cameraRig.setAutoOrbit(initial.autoOrbit);

  let paused = false;
  let renderTime = 0;
  let fps = 60;
  const snapshot: SimSnapshot = sim.snapshot();

  const getPickables = (): Pickable[] => [
    ...staticWorld.pickables,
    ...dynamicScene.pickables,
    ...surfaces.pickables,
  ];

  const photo: PhotoMode = createPhotoMode({
    canvas,
    setPaused: (p: boolean) => {
      paused = p;
    },
    isPaused: () => paused,
    renderOnce: () => renderFrame(0),
    setUiVisible: (v: boolean) => ui.setVisible(v),
  });

  const ui: UI = createUI({
    store,
    getEnv: () => snapshot.env,
    getCounts: () => ({ cars: snapshot.carCount, peds: snapshot.pedCount }),
    getSignIds: () => layout.signs.map((s) => s.id),
    setSignText: (id: number, text: string) => staticWorld.setSignText(id, text),
    togglePhotoMode: () => photo.toggle(),
    exportPng: () => photo.exportPng(),
    isPhotoMode: () => photo.isActive(),
  });

  createPicker({
    canvas,
    camera,
    getPickables,
    onPick: (result) => {
      if (result.kind === 'sign') sim.clickSign(result.id);
      else if (result.kind === 'lamp') sim.clickLamp(result.id);
      else sim.clickWater(result.point.x, result.point.z);
    },
  });

  function regenerate(seed: number): void {
    layout = sim.regenerate(seed);
    renderHost.layout = layout;
    staticWorld.rebuild(layout);
    dynamicScene.rebuild(layout);
    surfaces.rebuild(layout);
    pipeline.rebuild(layout);
    cameraRig.rebuild(layout);
  }

  store.subscribe((state: AppState, changed: (keyof AppState)[]) => {
    if (changed.includes('time')) sim.setTime(state.time);
    if (changed.includes('autoCycle')) sim.setAutoCycle(state.autoCycle);
    if (changed.includes('weather')) sim.setWeather(state.weather);
    if (changed.includes('autoWeather')) sim.setAutoWeather(state.autoWeather);
    if (changed.includes('themeId')) theme = getTheme(state.themeId);
    if (changed.includes('quality')) {
      pipeline.setQuality(state.quality);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, state.quality.pixelRatioCap));
      resize();
    }
    if (changed.includes('autoOrbit')) cameraRig.setAutoOrbit(state.autoOrbit);
    if (changed.includes('seed')) regenerate(state.seed);
  });

  function resize(): void {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    cameraRig.resize(width / Math.max(1, height));
    pipeline.resize(width, height);
  }
  window.addEventListener('resize', resize);
  resize();

  function handleEvents(): void {
    for (let i = 0; i < snapshot.eventCount; i++) {
      const kind = snapshot.events[i * EVENT_STRIDE];
      const message = EGG_TOASTS[kind];
      if (message) ui.toast(message, kind);
    }
  }

  function renderFrame(dt: number): void {
    sim.snapshot(snapshot);
    handleEvents();
    cameraRig.update(dt, renderTime);
    const ctx: FrameContext = {
      dt,
      time: renderTime,
      env: snapshot.env,
      theme,
      layout,
      sim: snapshot,
      camera,
      renderer,
    };
    staticWorld.update(ctx);
    dynamicScene.update(ctx);
    surfaces.update(ctx);
    pipeline.render(ctx);
  }

  let last = performance.now();
  function frame(now: number): void {
    const rawDt = Math.min((now - last) / 1000, 0.25);
    last = now;
    if (rawDt > 0) fps += (1 / rawDt - fps) * 0.08;
    renderTime += rawDt;
    const dt = paused ? 0 : rawDt;
    if (!paused) {
      sim.step(dt);
      // Centre the rain volume between the camera and its orbit target and
      // size it to the view distance, so rain covers the whole visible block
      // (near field, street, facades and rooftops) instead of a fixed box.
      const tx = cameraRig.target.x;
      const ty = cameraRig.target.y;
      const tz = cameraRig.target.z;
      const dist = Math.hypot(tx - camera.position.x, ty - camera.position.y, tz - camera.position.z);
      sim.setViewFocus(
        (camera.position.x + tx) * 0.5,
        (camera.position.y + ty) * 0.5,
        (camera.position.z + tz) * 0.5,
        Math.min(140, Math.max(45, dist * 0.6 + 30)),
      );
    }
    renderFrame(dt);
    ui.update({ env: snapshot.env, fps, cars: snapshot.carCount, peds: snapshot.pedCount });
    requestAnimationFrame(frame);
  }

  const project = (x: number, y: number, z: number): { x: number; y: number; visible: boolean } => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      visible: v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1,
    };
  };

  const projectPickable = (
    kind: PickKind,
    id: number,
    fallback: () => [number, number, number] | null,
  ): { x: number; y: number; visible: boolean } => {
    // Prefer the real pickable object so the reported position matches what a
    // click actually hits (e.g. a lamp head at the end of its arm).
    const hit = getPickables().find((p) => p.kind === kind && p.id === id);
    if (hit) {
      const v = new THREE.Vector3();
      hit.object.getWorldPosition(v);
      return project(v.x, v.y, v.z);
    }
    const f = fallback();
    return f ? project(f[0], f[1], f[2]) : { x: 0, y: 0, visible: false };
  };

  const debug: NeonDebugApi = {
    ready: false,
    version: '1.0.0',
    getState: () => ({
      seed: store.get().seed,
      time: snapshot.env.timeOfDay,
      weather: sim.weatherKind(),
      themeId: theme.id,
      autoCycle: store.get().autoCycle,
      autoWeather: store.get().autoWeather,
      autoOrbit: store.get().autoOrbit,
      paused,
      photoMode: photo.isActive(),
      fps,
      counts: {
        cars: snapshot.carCount,
        peds: snapshot.pedCount,
        rain: snapshot.rainCount,
        ripples: snapshot.rippleCount,
        signs: snapshot.signCount,
        lamps: snapshot.lampCount,
      },
    }),
    getEnv: () => ({ ...snapshot.env }),
    getSignScreenPos: (id: number) =>
      projectPickable('sign', id, () => {
        const s = layout.signs.find((x) => x.id === id);
        return s ? [s.x, s.y, s.z] : null;
      }),
    getLampScreenPos: (id: number) =>
      projectPickable('lamp', id, () => {
        const l = layout.lamps.find((x) => x.id === id);
        return l ? [l.x + l.armDirX * l.armLen, l.height, l.z + l.armDirZ * l.armLen] : null;
      }),
    getWaterScreenPos: (x: number, z: number) => project(x, layout.canal.waterY, z),
    getSignIntensity: (id: number) => snapshot.signs[id * SIGN_STATE_STRIDE] ?? 0,
    getSignGlitch: (id: number) => snapshot.signs[id * SIGN_STATE_STRIDE + 1] ?? 0,
    getLampOn: (id: number) => (snapshot.lamps[id * LAMP_STATE_STRIDE] ?? 0) > 0.5,
    rippleCount: () => snapshot.rippleCount,
    capture: () => {
      renderFrame(0);
      return canvas.toDataURL('image/png');
    },
    setTime: (hours: number) => store.set({ time: ((hours % 24) + 24) % 24 }),
    setWeather: (kind: number) => store.set({ weather: kind as AppState['weather'] }),
    setTheme: (id: string) => store.set({ themeId: id }),
    setSeed: (seed: number) => store.set({ seed: Math.floor(seed) >>> 0 }),
    triggerEvent: (kind: number) => sim.triggerEvent(kind),
  };
  window.__NEON__ = debug;

  requestAnimationFrame((now) => {
    last = now;
    frame(now);
    debug.ready = true;
  });
}
