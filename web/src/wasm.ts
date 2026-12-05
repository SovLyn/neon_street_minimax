/**
 * Thin typed wrapper around the wasm-pack glue in `./wasm/`.
 *
 * `loadSim` is used by the app; `loadSimFromBytes` exists so Node based tests
 * (vitest) can instantiate the same module without a fetch-capable loader.
 */
import init, {
  World as WasmWorld,
  contract_fingerprint,
  contract_version,
  initSync,
} from './wasm/neon_sim.js';
import {
  CAR_STRIDE,
  CONTRACT_VERSION,
  ENV_STRIDE,
  EVENT_STRIDE,
  LAMP_STATE_STRIDE,
  MAX_CARS,
  MAX_EVENTS,
  MAX_PEDS,
  MAX_RAIN,
  MAX_RIPPLES,
  PED_STRIDE,
  RAIN_STRIDE,
  RIPPLE_STRIDE,
  SIGNAL_STATE_STRIDE,
  SIGN_STATE_STRIDE,
  type EnvState,
  type Layout,
  type SimSnapshot,
} from './contract';

export interface SimApi {
  readonly layout: Layout;
  readonly seed: number;
  step(dt: number): void;
  /** Reads every typed array out of wasm. Reuses `out` when given. */
  snapshot(out?: SimSnapshot): SimSnapshot;
  clickSign(id: number): void;
  clickLamp(id: number): void;
  clickWater(x: number, z: number): void;
  setTime(hours: number): void;
  setAutoCycle(on: boolean): void;
  setWeather(kind: number): void;
  setAutoWeather(on: boolean): void;
  setTrafficMultiplier(m: number): void;
  setViewFocus(x: number, y: number, z: number, radius: number): void;
  triggerEvent(kind: number): void;
  weatherKind(): number;
  regenerate(seed: number): Layout;
  dispose(): void;
}

interface Fingerprint {
  version: string;
  carStride: number;
  pedStride: number;
  rainStride: number;
  rippleStride: number;
  signStateStride: number;
  lampStateStride: number;
  signalStateStride: number;
  envStride: number;
  eventStride: number;
  maxCars: number;
  maxPeds: number;
  maxRain: number;
  maxRipples: number;
  maxEvents: number;
}

/** Throws when the wasm build and `contract.ts` disagree. */
export function assertContract(): void {
  const fp = JSON.parse(contract_fingerprint()) as Fingerprint;
  const expected: Fingerprint = {
    version: CONTRACT_VERSION,
    carStride: CAR_STRIDE,
    pedStride: PED_STRIDE,
    rainStride: RAIN_STRIDE,
    rippleStride: RIPPLE_STRIDE,
    signStateStride: SIGN_STATE_STRIDE,
    lampStateStride: LAMP_STATE_STRIDE,
    signalStateStride: SIGNAL_STATE_STRIDE,
    envStride: ENV_STRIDE,
    eventStride: EVENT_STRIDE,
    maxCars: MAX_CARS,
    maxPeds: MAX_PEDS,
    maxRain: MAX_RAIN,
    maxRipples: MAX_RIPPLES,
    maxEvents: MAX_EVENTS,
  };
  const mismatches = (Object.keys(expected) as (keyof Fingerprint)[])
    .filter((k) => fp[k] !== expected[k])
    .map((k) => `${k}: wasm=${fp[k]} ts=${expected[k]}`);
  if (mismatches.length > 0) {
    throw new Error(`wasm/TypeScript contract mismatch: ${mismatches.join(', ')}`);
  }
  if (contract_version() !== CONTRACT_VERSION) {
    throw new Error(`contract version mismatch: wasm=${contract_version()} ts=${CONTRACT_VERSION}`);
  }
}

function envFromArray(a: Float32Array): EnvState {
  return {
    timeOfDay: a[0],
    dayFactor: a[1],
    neonLevel: a[2],
    windowLit: a[3],
    trafficDensity: a[4],
    rain: a[5],
    wetness: a[6],
    fog: a[7],
    wind: a[8],
    snow: a[9],
    lightning: a[10],
    cloud: a[11],
    waterAmp: a[12],
    streetLight: a[13],
    pedDensity: a[14],
    simTime: a[15],
  };
}

function emptySnapshot(): SimSnapshot {
  return {
    cars: new Float32Array(0),
    carCount: 0,
    peds: new Float32Array(0),
    pedCount: 0,
    rain: new Float32Array(0),
    rainCount: 0,
    ripples: new Float32Array(0),
    rippleCount: 0,
    signs: new Float32Array(0),
    signCount: 0,
    lamps: new Float32Array(0),
    lampCount: 0,
    signals: new Float32Array(0),
    signalCount: 0,
    events: new Float32Array(0),
    eventCount: 0,
    env: envFromArray(new Float32Array(ENV_STRIDE)),
  };
}

class WasmSim implements SimApi {
  private world: WasmWorld;
  layout: Layout;
  seed: number;

  constructor(world: WasmWorld) {
    this.world = world;
    this.layout = JSON.parse(world.layout_json()) as Layout;
    this.seed = world.seed();
  }

  step(dt: number): void {
    this.world.step(dt);
  }

  snapshot(out?: SimSnapshot): SimSnapshot {
    const s = out ?? emptySnapshot();
    s.cars = this.world.cars();
    s.carCount = s.cars.length / CAR_STRIDE;
    s.peds = this.world.peds();
    s.pedCount = s.peds.length / PED_STRIDE;
    s.rain = this.world.rain();
    s.rainCount = s.rain.length / RAIN_STRIDE;
    s.ripples = this.world.ripples();
    s.rippleCount = s.ripples.length / RIPPLE_STRIDE;
    s.signs = this.world.sign_states();
    s.signCount = s.signs.length / SIGN_STATE_STRIDE;
    s.lamps = this.world.lamp_states();
    s.lampCount = s.lamps.length / LAMP_STATE_STRIDE;
    s.signals = this.world.signal_states();
    s.signalCount = s.signals.length / SIGNAL_STATE_STRIDE;
    s.events = this.world.poll_events();
    s.eventCount = s.events.length / EVENT_STRIDE;
    s.env = envFromArray(this.world.env());
    return s;
  }

  clickSign(id: number): void {
    this.world.click_sign(id);
  }

  clickLamp(id: number): void {
    this.world.click_lamp(id);
  }

  clickWater(x: number, z: number): void {
    this.world.click_water(x, z);
  }

  setTime(hours: number): void {
    this.world.set_time(hours);
  }

  setAutoCycle(on: boolean): void {
    this.world.set_auto_cycle(on);
  }

  setWeather(kind: number): void {
    this.world.set_weather(kind);
  }

  setAutoWeather(on: boolean): void {
    this.world.set_auto_weather(on);
  }

  setTrafficMultiplier(m: number): void {
    this.world.set_traffic_multiplier(m);
  }

  setViewFocus(x: number, y: number, z: number, radius: number): void {
    this.world.set_view_focus(x, y, z, radius);
  }

  triggerEvent(kind: number): void {
    this.world.trigger_event(kind);
  }

  weatherKind(): number {
    return this.world.weather_kind();
  }

  regenerate(seed: number): Layout {
    this.layout = JSON.parse(this.world.regenerate(seed)) as Layout;
    this.seed = seed;
    return this.layout;
  }

  dispose(): void {
    this.world.free();
  }
}

/** Browser entry point: fetches the `.wasm` next to the glue module. */
export async function loadSim(seed: number): Promise<SimApi> {
  await init();
  assertContract();
  return new WasmSim(new WasmWorld(seed));
}

/** Node / test entry point: instantiate from raw wasm bytes. */
export function loadSimFromBytes(bytes: Uint8Array | ArrayBuffer, seed: number): SimApi {
  initSync({ module: bytes });
  assertContract();
  return new WasmSim(new WasmWorld(seed));
}

export type { SimSnapshot };
