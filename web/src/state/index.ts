/**
 * Application state store, URL state encoding, colour themes and presets.
 * Owned by the UI agent (T4).
 *
 * Design notes
 * - Everything here is framework agnostic and free of DOM assumptions so the
 *   module also runs inside Node (vitest) and during SSR.
 * - `readUrlState` never throws and never yields `NaN`: malformed parameters
 *   are dropped and out-of-range values are clamped.
 * - `writeUrlState` mirrors the state into `location.search` through
 *   `history.replaceState` (default) or `history.pushState`.
 */
import type { Preset, QualitySettings, Theme, WeatherKind } from '../contract';

export interface AppState {
  seed: number;
  /** Last time set by the user (hours 0..24). The live value is `env.timeOfDay`. */
  time: number;
  autoCycle: boolean;
  weather: WeatherKind;
  autoWeather: boolean;
  themeId: string;
  quality: QualitySettings;
  autoOrbit: boolean;
}

export interface StateStore {
  get(): AppState;
  set(patch: Partial<AppState>): void;
  subscribe(
    listener: (state: AppState, changed: (keyof AppState)[]) => void,
  ): () => void;
}

// ---------------------------------------------------------------------------
// quality
// ---------------------------------------------------------------------------

export const DEFAULT_QUALITY: QualitySettings = {
  bloom: true,
  bloomStrength: 0.9,
  chromatic: true,
  grain: true,
  reflections: true,
  pixelRatioCap: 1.5,
};

export const WEATHER_OPTIONS: { kind: WeatherKind; name: string }[] = [
  { kind: 0, name: '晴' },
  { kind: 1, name: '雨' },
  { kind: 2, name: '雾' },
  { kind: 3, name: '雪' },
  { kind: 4, name: '雷暴' },
];

// ---------------------------------------------------------------------------
// themes - each one has a distinct personality: 6 neon colours, 6 facade tints,
// a full sky/fog/ground palette and its own UI accent.
// ---------------------------------------------------------------------------

export const THEMES: Theme[] = [
  {
    id: 'cyber',
    name: '赛博青紫',
    neon: ['#ff2d95', '#00e5ff', '#b14cff', '#ffe14d', '#39ff88', '#ff7a1a'],
    building: ['#1b1f2e', '#232838', '#2a2438', '#1f2a33', '#2b2b33', '#262030'],
    sky: { night: '#070b1a', dusk: '#3a1f4d', day: '#5f86b8', horizon: '#1a2240' },
    fog: '#141a30',
    road: '#15171c',
    sidewalk: '#2b2e36',
    water: '#06121f',
    waterGlow: '#ff2d95',
    ambient: '#3b4a7a',
    moon: '#9db4ff',
    ui: {
      bg: '#0b0d16',
      panel: 'rgba(14, 17, 28, 0.82)',
      text: '#e8ecff',
      muted: '#8f97ba',
      accent: '#00e5ff',
      border: 'rgba(0, 229, 255, 0.32)',
    },
  },
  {
    id: 'sunset',
    name: '落日橙青',
    neon: ['#ff7a18', '#ffc247', '#ff4f5e', '#2ee6c5', '#ff9f68', '#ffe9c7'],
    building: ['#33222b', '#3c2a2a', '#2b2634', '#40302a', '#362a35', '#2e2430'],
    sky: { night: '#1a1030', dusk: '#ff8a4c', day: '#8ab6d6', horizon: '#ffb27a' },
    fog: '#5a3446',
    road: '#241c22',
    sidewalk: '#3a3038',
    water: '#1a1226',
    waterGlow: '#ff8a3d',
    ambient: '#7a4a55',
    moon: '#ffd9a8',
    ui: {
      bg: '#170f16',
      panel: 'rgba(34, 20, 26, 0.84)',
      text: '#ffeede',
      muted: '#c49b8c',
      accent: '#ff9a3c',
      border: 'rgba(255, 154, 60, 0.34)',
    },
  },
  {
    id: 'matrix',
    name: '数码矩阵',
    neon: ['#39ff14', '#9dff4d', '#00ffa3', '#c6ff00', '#1affd0', '#e8ffb0'],
    building: ['#101a12', '#13201a', '#0e1c18', '#162018', '#12211d', '#0d1914'],
    sky: { night: '#03120a', dusk: '#0a2a18', day: '#5d8f72', horizon: '#0b2318' },
    fog: '#08200f',
    road: '#0d1611',
    sidewalk: '#1b2a20',
    water: '#03140c',
    waterGlow: '#39ff14',
    ambient: '#2f6b45',
    moon: '#b6ffcf',
    ui: {
      bg: '#06120a',
      panel: 'rgba(8, 26, 15, 0.84)',
      text: '#dcffe4',
      muted: '#7fb894',
      accent: '#39ff14',
      border: 'rgba(57, 255, 20, 0.34)',
    },
  },
  {
    id: 'aurora',
    name: '极光冰蓝',
    neon: ['#6ce5ff', '#a78bfa', '#f0f4ff', '#4dd6c1', '#8fb8ff', '#d9b3ff'],
    building: ['#182433', '#1d2a3c', '#222a3d', '#16252e', '#1f2b3a', '#1a2230'],
    sky: { night: '#071525', dusk: '#2a4a74', day: '#a8cbe8', horizon: '#1d4a6b' },
    fog: '#153049',
    road: '#161d26',
    sidewalk: '#2b3745',
    water: '#08202f',
    waterGlow: '#6ce5ff',
    ambient: '#4a7ba8',
    moon: '#e6f2ff',
    ui: {
      bg: '#071019',
      panel: 'rgba(12, 26, 40, 0.82)',
      text: '#e6f3ff',
      muted: '#89a6c2',
      accent: '#6ce5ff',
      border: 'rgba(108, 229, 255, 0.32)',
    },
  },
  {
    id: 'candy',
    name: '糖果粉彩',
    neon: ['#ff6fb5', '#ffd1e8', '#7be0ff', '#ffe27a', '#b18bff', '#ff9a8b'],
    building: ['#2e2233', '#37263a', '#2b2536', '#3a2a3c', '#31263a', '#2a2230'],
    sky: { night: '#241232', dusk: '#8a4a8f', day: '#cfa6d8', horizon: '#ffb8dc' },
    fog: '#43284f',
    road: '#221a26',
    sidewalk: '#3b2f40',
    water: '#1d1230',
    waterGlow: '#ff6fb5',
    ambient: '#7a5a90',
    moon: '#ffe1f2',
    ui: {
      bg: '#150c1c',
      panel: 'rgba(31, 17, 40, 0.84)',
      text: '#ffe9f6',
      muted: '#c39ac0',
      accent: '#ff6fb5',
      border: 'rgba(255, 111, 181, 0.34)',
    },
  },
  {
    id: 'amber',
    name: '琥珀单色',
    neon: ['#ffb300', '#ff8a00', '#ffd764', '#ff5f1f', '#ffe9b0', '#c96a00'],
    building: ['#241c14', '#2b2118', '#231b12', '#2f241a', '#281f16', '#1f180f'],
    sky: { night: '#150e06', dusk: '#5a3a14', day: '#c8a273', horizon: '#2e1d0a' },
    fog: '#2a1d0e',
    road: '#1a140d',
    sidewalk: '#332619',
    water: '#150f06',
    waterGlow: '#ffb300',
    ambient: '#7a5520',
    moon: '#ffdd9e',
    ui: {
      bg: '#120d07',
      panel: 'rgba(30, 22, 13, 0.85)',
      text: '#ffeccd',
      muted: '#b79a6d',
      accent: '#ffb300',
      border: 'rgba(255, 179, 0, 0.34)',
    },
  },
];

export const PRESETS: Preset[] = [
  { id: 'rainy-night', name: '雨夜霓虹', time: 21.5, weather: 1, themeId: 'cyber' },
  { id: 'sunset-blvd', name: '落日大道', time: 18.4, weather: 0, themeId: 'sunset' },
  { id: 'matrix-midnight', name: '矩阵午夜', time: 23.5, weather: 2, themeId: 'matrix' },
  { id: 'aurora-snow', name: '极光雪夜', time: 20.2, weather: 3, themeId: 'aurora' },
  { id: 'candy-dusk', name: '糖果黄昏', time: 17.8, weather: 0, themeId: 'candy' },
  { id: 'amber-storm', name: '琥珀雷暴', time: 19.6, weather: 4, themeId: 'amber' },
];

export function getTheme(id: string): Theme {
  for (const theme of THEMES) if (theme.id === id) return theme;
  return THEMES[0];
}

// ---------------------------------------------------------------------------
// URL state:  ?seed=&t=&w=&th=&auto=&aw=&orbit=
// ---------------------------------------------------------------------------

/** `?t` accepts 0..24, `?w` accepts 0..4 - anything else is clamped or dropped. */
const URL_KEYS = ['seed', 't', 'w', 'th', 'auto', 'aw', 'orbit'] as const;

function hasLocation(): boolean {
  return typeof location !== 'undefined' && typeof location.search === 'string';
}

/**
 * Last query string written by `writeUrlState`. Used as a fallback so the state
 * round-trips in environments without `location` (Node tests, SSR).
 */
let fallbackSearch = '';

/** The query string the page was loaded with (`''` outside the browser). */
function initialSearch(): string {
  return hasLocation() ? location.search : '';
}

/** Parse a finite number out of a raw query value; `null` when malformed. */
function parseNumber(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Parse an on/off flag; `null` when the value is not a recognised boolean. */
function parseFlag(raw: string | null): boolean | null {
  if (raw === null) return null;
  const value = raw.trim().toLowerCase();
  if (value === '1' || value === 'true' || value === 'on' || value === 'yes') return true;
  if (value === '0' || value === 'false' || value === 'off' || value === 'no') return false;
  return null;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Parse `?seed=&t=&w=&th=&auto=&aw=&orbit=` into a partial state. */
export function readUrlState(search?: string): Partial<AppState> {
  const raw = search ?? (hasLocation() ? location.search : fallbackSearch);
  const query = new URLSearchParams(raw);
  const out: Partial<AppState> = {};

  const seed = parseNumber(query.get('seed'));
  if (seed !== null) out.seed = Math.floor(clamp(seed, 0, 4294967295)) >>> 0;

  const time = parseNumber(query.get('t'));
  if (time !== null) out.time = clamp(time, 0, 24);

  const weather = parseNumber(query.get('w'));
  if (weather !== null) out.weather = clamp(Math.floor(weather), 0, 4) as WeatherKind;

  const themeId = query.get('th');
  if (themeId !== null && THEMES.some((theme) => theme.id === themeId)) out.themeId = themeId;

  const auto = parseFlag(query.get('auto'));
  if (auto !== null) out.autoCycle = auto;

  const autoWeather = parseFlag(query.get('aw'));
  if (autoWeather !== null) out.autoWeather = autoWeather;

  const orbit = parseFlag(query.get('orbit'));
  if (orbit !== null) out.autoOrbit = orbit;

  return out;
}

/** Serialise the state into the canonical query string (no leading `?`). */
export function encodeUrlState(state: AppState): string {
  const query = new URLSearchParams();
  query.set('seed', String(Math.max(0, Math.floor(state.seed)) >>> 0));
  query.set('t', clamp(state.time, 0, 24).toFixed(2));
  query.set('w', String(clamp(Math.floor(state.weather), 0, 4)));
  query.set('th', getTheme(state.themeId).id);
  query.set('auto', state.autoCycle ? '1' : '0');
  query.set('aw', state.autoWeather ? '1' : '0');
  query.set('orbit', state.autoOrbit ? '1' : '0');
  return query.toString();
}

/**
 * Mirror the state into the address bar. `replace` defaults to `true` so
 * dragging the time slider does not flood the back-forward history.
 */
export function writeUrlState(state: AppState, replace = true): void {
  const search = `?${encodeUrlState(state)}`;
  fallbackSearch = search;
  if (typeof history === 'undefined' || typeof location === 'undefined') return;
  try {
    const url = `${location.pathname}${search}${location.hash}`;
    if (replace) history.replaceState(history.state ?? null, '', url);
    else history.pushState(null, '', url);
  } catch {
    // Sandboxed iframes / file:// origins may reject state changes; ignore.
  }
}

// ---------------------------------------------------------------------------
// store
// ---------------------------------------------------------------------------

export const DEFAULT_STATE: AppState = {
  seed: 20261,
  time: 21.5,
  autoCycle: true,
  weather: 1,
  autoWeather: false,
  themeId: THEMES[0].id,
  quality: { ...DEFAULT_QUALITY },
  autoOrbit: false,
};

function sameQuality(a: QualitySettings, b: QualitySettings): boolean {
  return (
    a.bloom === b.bloom &&
    a.bloomStrength === b.bloomStrength &&
    a.chromatic === b.chromatic &&
    a.grain === b.grain &&
    a.reflections === b.reflections &&
    a.pixelRatioCap === b.pixelRatioCap
  );
}

function clampQuality(quality: QualitySettings): QualitySettings {
  const strength = Number.isFinite(quality.bloomStrength)
    ? clamp(quality.bloomStrength, 0, 2)
    : DEFAULT_QUALITY.bloomStrength;
  const pixelRatioCap = Number.isFinite(quality.pixelRatioCap)
    ? clamp(quality.pixelRatioCap, 1, 2)
    : DEFAULT_QUALITY.pixelRatioCap;
  return {
    bloom: Boolean(quality.bloom),
    bloomStrength: strength,
    chromatic: Boolean(quality.chromatic),
    grain: Boolean(quality.grain),
    reflections: Boolean(quality.reflections),
    pixelRatioCap,
  };
}

/** Sanitise a patch coming from UI controls or the debug API. */
function sanitize(patch: Partial<AppState>, base: AppState): Partial<AppState> {
  const out: Partial<AppState> = {};
  if (patch.seed !== undefined) {
    const seed = Number(patch.seed);
    out.seed = Number.isFinite(seed) ? Math.floor(clamp(seed, 0, 4294967295)) >>> 0 : base.seed;
  }
  if (patch.time !== undefined) {
    const time = Number(patch.time);
    out.time = Number.isFinite(time) ? clamp(time, 0, 24) : base.time;
  }
  if (patch.weather !== undefined) {
    const weather = Number(patch.weather);
    out.weather = (
      Number.isFinite(weather) ? clamp(Math.floor(weather), 0, 4) : base.weather
    ) as WeatherKind;
  }
  if (patch.themeId !== undefined) out.themeId = getTheme(String(patch.themeId)).id;
  if (patch.quality !== undefined) out.quality = clampQuality(patch.quality);
  if (patch.autoCycle !== undefined) out.autoCycle = Boolean(patch.autoCycle);
  if (patch.autoWeather !== undefined) out.autoWeather = Boolean(patch.autoWeather);
  if (patch.autoOrbit !== undefined) out.autoOrbit = Boolean(patch.autoOrbit);
  return out;
}

/** True when the two states are field-by-field identical. */
function sameState(a: AppState, b: AppState): boolean {
  return (
    a.seed === b.seed &&
    a.time === b.time &&
    a.autoCycle === b.autoCycle &&
    a.weather === b.weather &&
    a.autoWeather === b.autoWeather &&
    a.themeId === b.themeId &&
    a.autoOrbit === b.autoOrbit &&
    sameQuality(a.quality, b.quality)
  );
}

export function createStateStore(): StateStore {
  let state: AppState = {
    ...DEFAULT_STATE,
    quality: { ...DEFAULT_QUALITY },
    ...readUrlState(initialSearch()),
  };
  const listeners = new Set<(s: AppState, changed: (keyof AppState)[]) => void>();
  return {
    get: (): AppState => state,
    set(patch: Partial<AppState>): void {
      const next = sanitize(patch, state);
      const changed = (Object.keys(next) as (keyof AppState)[]).filter((key) => {
        const before = state[key];
        const after = next[key];
        if (key === 'quality') {
          return after !== undefined && !sameQuality(before as QualitySettings, after as QualitySettings);
        }
        return after !== undefined && after !== before;
      });
      if (changed.length === 0) return;
      state = { ...state, ...next };
      writeUrlState(state);
      for (const listener of [...listeners]) listener(state, changed);
    },
    subscribe(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Helper used by tests and the UI: which URL keys exist at all. */
export function urlStateKeys(): readonly string[] {
  return URL_KEYS;
}

/** True when the given state is deep-equal to another one (tests, UI diffing). */
export function statesEqual(a: AppState, b: AppState): boolean {
  return sameState(a, b);
}
