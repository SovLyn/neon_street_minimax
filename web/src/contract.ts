/**
 * Cross-language contract between the Rust/WASM simulation core and the
 * TypeScript renderer. Mirrors `src/consts.rs` and `docs/CONTRACT.md`.
 *
 * Do not change a stride, limit or enum value here without changing the Rust
 * mirror - `assertContract()` in `wasm.ts` verifies them at start-up.
 */
import type * as THREE from 'three';

export const CONTRACT_VERSION = '1.0.0';

// ---- typed-array strides (floats per record) -------------------------------
export const CAR_STRIDE = 10;
export const PED_STRIDE = 10;
export const RAIN_STRIDE = 5;
export const RIPPLE_STRIDE = 4;
export const SIGN_STATE_STRIDE = 2;
export const LAMP_STATE_STRIDE = 2;
export const SIGNAL_STATE_STRIDE = 1;
export const ENV_STRIDE = 16;
export const EVENT_STRIDE = 8;

// ---- hard capacity limits --------------------------------------------------
export const MAX_CARS = 64;
export const MAX_PEDS = 96;
export const MAX_RAIN = 12000;
export const MAX_RIPPLES = 24;
export const MAX_EVENTS = 8;

// ---- car record layout -----------------------------------------------------
export const CAR_X = 0;
export const CAR_Z = 1;
export const CAR_HEADING = 2; // radians, 0 = +X, PI/2 = +Z
export const CAR_SPEED = 3; // m/s
export const CAR_LENGTH = 4;
export const CAR_WIDTH = 5;
export const CAR_HEIGHT = 6;
export const CAR_KIND = 7; // 0 sedan, 1 van, 2 truck, 3 taxi
export const CAR_TINT = 8; // 0..5 palette index
export const CAR_BRAKE = 9; // 1 = braking / stopped at a light

// ---- pedestrian record layout ----------------------------------------------
export const PED_X = 0;
export const PED_Z = 1;
export const PED_HEADING = 2;
export const PED_SPEED = 3;
export const PED_STATE = 4; // 0 walk, 1 wait, 2 cross, 3 idle
export const PED_UMBRELLA = 5; // 0 or 1
export const PED_SCALE = 6;
export const PED_PHASE = 7; // walk-cycle phase, radians
export const PED_TINT = 8; // 0..5 palette index

// ---- rain record layout ----------------------------------------------------
export const RAIN_X = 0;
export const RAIN_Y = 1;
export const RAIN_Z = 2;
export const RAIN_LEN = 3; // streak length in metres (tiny for snow)
export const RAIN_ALPHA = 4;

// ---- ripple record layout --------------------------------------------------
export const RIPPLE_X = 0;
export const RIPPLE_Z = 1;
export const RIPPLE_AGE = 2;
export const RIPPLE_STRENGTH = 3;

// ---- sign / lamp state layouts ---------------------------------------------
export const SIGN_STATE_INTENSITY = 0; // 0..2 (1 = normal)
export const SIGN_STATE_GLITCH = 1; // 0..1
export const LAMP_STATE_ON = 0;
export const LAMP_STATE_INTENSITY = 1;

// ---- env record layout -----------------------------------------------------
export const ENV_TIME_OF_DAY = 0;
export const ENV_DAY_FACTOR = 1;
export const ENV_NEON_LEVEL = 2;
export const ENV_WINDOW_LIT = 3;
export const ENV_TRAFFIC_DENSITY = 4;
export const ENV_RAIN = 5;
export const ENV_WETNESS = 6;
export const ENV_FOG = 7;
export const ENV_WIND = 8;
export const ENV_SNOW = 9;
export const ENV_LIGHTNING = 10;
export const ENV_CLOUD = 11;
export const ENV_WATER_AMP = 12;
export const ENV_STREET_LIGHT = 13;
export const ENV_PED_DENSITY = 14;
export const ENV_SIM_TIME = 15;

// ---- enums -----------------------------------------------------------------
export const SIGNAL_GREEN = 0;
export const SIGNAL_YELLOW = 1;
export const SIGNAL_RED = 2;

export type WeatherKind = 0 | 1 | 2 | 3 | 4;
export const WEATHER_CLEAR = 0;
export const WEATHER_RAIN = 1;
export const WEATHER_FOG = 2;
export const WEATHER_SNOW = 3;
export const WEATHER_STORM = 4;
export const WEATHER_KIND_COUNT = 5;

export const EVENT_UFO = 0; // p0 startX, p1 startY, p2 startZ, p3 endX, p4 endZ, p5 duration, p6 seed
export const EVENT_CAT = 1; // p0 startX, p1 startZ, p2 endX, p3 endZ, p4 duration, p5 seed
export const EVENT_NEON_FLASH = 2; // p0 duration, p1 intensity
export const EVENT_LIGHTNING = 3; // p0 intensity, p1 x, p2 z, p3 duration
export const EVENT_BLACKOUT = 4; // p0 duration

export const AXIS_X = 0;
export const AXIS_Z = 1;

export const SIGN_HORIZONTAL = 0;
export const SIGN_VERTICAL = 1;
export const SIGN_ROOFTOP = 2;

export const PROP_BENCH = 0;
export const PROP_VENDING = 1;
export const PROP_BIN = 2;
export const PROP_HYDRANT = 3;
export const PROP_TREE = 4;
export const PROP_RAILING = 5;
export const PROP_BOLLARD = 6;
export const PROP_KIOSK = 7;
export const PROP_MANHOLE = 8;
export const PROP_CRATE = 9;

export const ROOF_FLAT = 0;
export const ROOF_TANK = 1;
export const ROOF_ANTENNA = 2;
export const ROOF_BILLBOARD_FRAME = 3;

// ---- layout (JSON produced by Rust) ----------------------------------------
export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** `axis` = AXIS_X: lane runs along X and `coord` is its Z centre. */
export interface Lane {
  id: number;
  axis: number;
  coord: number;
  start: number;
  end: number;
  dir: number;
  width: number;
}

/** `axis` is the axis the *pedestrian walks along*. */
export interface Crosswalk extends Rect {
  id: number;
  axis: number;
}

export interface StopLine {
  id: number;
  laneId: number;
  axis: number;
  pos: number;
  coord: number;
  width: number;
}

export interface Road {
  main: Rect;
  cross: Rect;
  intersection: Rect;
  lanes: Lane[];
  crosswalks: Crosswalk[];
  stopLines: StopLine[];
}

export interface Canal extends Rect {
  waterY: number;
  quayY: number;
}

/** A deck crossing the canal (the cross street continues over it). */
export interface Bridge extends Rect {
  /** Height of the drivable deck surface (flush with the street). */
  deckY: number;
}

/** Local frame: width along local X, depth along local Z, front = local +Z. */
export interface Building {
  id: number;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  style: number;
  tint: number;
  windowCols: number;
  windowRows: number;
  seed: number;
  roofKind: number;
  roofX: number;
  roofZ: number;
}

/** Same local frame as buildings: the readable face is local +Z. */
export interface Sign {
  id: number;
  kind: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  rotY: number;
  colorIndex: number;
  text: string;
  style: number;
  buildingId: number;
  flicker: number;
}

export interface Lamp {
  id: number;
  x: number;
  z: number;
  height: number;
  armDirX: number;
  armDirZ: number;
  armLen: number;
}

export interface TrafficLight {
  id: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  axis: number;
}

export interface Prop {
  id: number;
  kind: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
  len: number;
}

export interface Layout {
  seed: number;
  bounds: Bounds;
  road: Road;
  canal: Canal;
  bridges: Bridge[];
  sidewalks: Rect[];
  buildings: Building[];
  signs: Sign[];
  lamps: Lamp[];
  trafficLights: TrafficLight[];
  props: Prop[];
}

// ---- environment snapshot --------------------------------------------------
export interface EnvState {
  timeOfDay: number; // 0..24
  dayFactor: number; // 0 night .. 1 day
  neonLevel: number; // 0..1
  windowLit: number; // 0..1
  trafficDensity: number; // 0..1
  rain: number; // 0..1
  wetness: number; // 0..1
  fog: number; // 0..1
  wind: number; // 0..1
  snow: number; // 0..1
  lightning: number; // 0..1
  cloud: number; // 0..1
  waterAmp: number; // 0..2
  streetLight: number; // 0..1
  pedDensity: number; // 0..1
  simTime: number; // seconds
}

// ---- theming ---------------------------------------------------------------
export interface Theme {
  id: string;
  name: string;
  /** Exactly 6 neon colours; `Sign.colorIndex` indexes into this. */
  neon: string[];
  /** Exactly 6 facade tints; `Building.tint` indexes into this. */
  building: string[];
  sky: { night: string; dusk: string; day: string; horizon: string };
  fog: string;
  road: string;
  sidewalk: string;
  water: string;
  /** Colour of neon light spilling onto the water / wet road. */
  waterGlow: string;
  ambient: string;
  moon: string;
  ui: {
    bg: string;
    panel: string;
    text: string;
    muted: string;
    accent: string;
    border: string;
  };
}

export interface Preset {
  id: string;
  name: string;
  time: number;
  weather: WeatherKind;
  themeId: string;
}

export interface QualitySettings {
  bloom: boolean;
  bloomStrength: number; // 0..2
  chromatic: boolean;
  grain: boolean;
  reflections: boolean;
  pixelRatioCap: number; // 1..2
}

// ---- per-frame snapshot handed to every scene module -----------------------
export interface SimSnapshot {
  cars: Float32Array;
  carCount: number;
  peds: Float32Array;
  pedCount: number;
  rain: Float32Array;
  rainCount: number;
  ripples: Float32Array;
  rippleCount: number;
  signs: Float32Array;
  signCount: number;
  lamps: Float32Array;
  lampCount: number;
  signals: Float32Array;
  signalCount: number;
  events: Float32Array;
  eventCount: number;
  env: EnvState;
}

export interface FrameContext {
  /** Seconds since the previous frame (0 while paused). */
  dt: number;
  /** Monotonic render time in seconds. */
  time: number;
  env: EnvState;
  theme: Theme;
  layout: Layout;
  sim: SimSnapshot;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
}

// ---- module contracts ------------------------------------------------------
export type PickKind = 'sign' | 'lamp' | 'water';

export interface Pickable {
  object: THREE.Object3D;
  kind: PickKind;
  /** Sign / lamp id; 0 for water. */
  id: number;
}

/** Every scene module implements this. */
export interface SceneModule {
  group: THREE.Object3D;
  /** Called once per frame, before rendering. */
  update(ctx: FrameContext): void;
  /** Objects the picker may hit (signs, lamps, water surface). */
  pickables: Pickable[];
  dispose(): void;
}

export interface RebuildableSceneModule extends SceneModule {
  /** Rebuild all geometry for a newly generated layout. */
  rebuild(layout: Layout): void;
}

export interface PickResult {
  kind: PickKind;
  id: number;
  point: { x: number; y: number; z: number };
}
