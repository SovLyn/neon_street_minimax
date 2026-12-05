/**
 * Application state store, URL state encoding, colour themes and presets.
 * Owned by the UI agent.
 *
 * This file is a stub with one default theme so the app compiles and runs
 * before the real implementation lands.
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
      panel: 'rgba(16, 18, 30, 0.78)',
      text: '#e8ecff',
      muted: '#8e96b8',
      accent: '#00e5ff',
      border: 'rgba(0, 229, 255, 0.35)',
    },
  },
];

export const PRESETS: Preset[] = [
  { id: 'rainy-night', name: '雨夜霓虹', time: 21.5, weather: 1, themeId: 'cyber' },
  { id: 'dusk-clear', name: '黄昏晴街', time: 18.6, weather: 0, themeId: 'cyber' },
  { id: 'foggy-dawn', name: '雾晨', time: 6.2, weather: 2, themeId: 'cyber' },
];

export function getTheme(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Parse `?seed=&t=&w=&th=&auto=&aw=&orbit=` into a partial state. */
export function readUrlState(search?: string): Partial<AppState> {
  const q = new URLSearchParams(search ?? (typeof location !== 'undefined' ? location.search : ''));
  const out: Partial<AppState> = {};
  const seed = Number(q.get('seed'));
  if (q.has('seed') && Number.isFinite(seed)) out.seed = Math.floor(seed) >>> 0;
  const time = Number(q.get('t'));
  if (q.has('t') && Number.isFinite(time)) out.time = ((time % 24) + 24) % 24;
  const weather = Number(q.get('w'));
  if (q.has('w') && Number.isFinite(weather)) out.weather = (Math.max(0, Math.min(4, Math.floor(weather))) as WeatherKind);
  const theme = q.get('th');
  if (theme && THEMES.some((t) => t.id === theme)) out.themeId = theme;
  if (q.has('auto')) out.autoCycle = q.get('auto') === '1';
  if (q.has('aw')) out.autoWeather = q.get('aw') === '1';
  if (q.has('orbit')) out.autoOrbit = q.get('orbit') === '1';
  return out;
}

export function writeUrlState(state: AppState, replace = true): void {
  if (typeof history === 'undefined') return;
  const q = new URLSearchParams();
  q.set('seed', String(state.seed));
  q.set('t', state.time.toFixed(2));
  q.set('w', String(state.weather));
  q.set('th', state.themeId);
  q.set('auto', state.autoCycle ? '1' : '0');
  q.set('aw', state.autoWeather ? '1' : '0');
  q.set('orbit', state.autoOrbit ? '1' : '0');
  const url = `${location.pathname}?${q.toString()}`;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
}

export function createStateStore(): StateStore {
  let state: AppState = {
    seed: 20261,
    time: 21.5,
    autoCycle: true,
    weather: 1,
    autoWeather: false,
    themeId: THEMES[0].id,
    quality: { ...DEFAULT_QUALITY },
    autoOrbit: false,
    ...readUrlState(),
  };
  const listeners = new Set<(s: AppState, changed: (keyof AppState)[]) => void>();
  return {
    get: () => state,
    set(patch: Partial<AppState>): void {
      const changed = (Object.keys(patch) as (keyof AppState)[]).filter(
        (k) => patch[k] !== undefined && patch[k] !== state[k],
      );
      if (changed.length === 0) return;
      state = { ...state, ...patch };
      writeUrlState(state);
      for (const l of listeners) l(state, changed);
    },
    subscribe(listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
