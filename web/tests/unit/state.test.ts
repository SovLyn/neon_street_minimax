/**
 * Unit tests for the UI agent's state module: themes, presets, URL state and
 * the store. These run in Node (vitest `environment: 'node'`), which is why the
 * module must stay free of DOM assumptions.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_QUALITY,
  PRESETS,
  THEMES,
  WEATHER_OPTIONS,
  createStateStore,
  getTheme,
  readUrlState,
  writeUrlState,
  type AppState,
} from '../../src/state';
import type { WeatherKind } from '../../src/contract';

/** `#rgb` or `#rrggbb`. */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

describe('themes', () => {
  it('ships at least five themes with distinct ids', () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(5);
    const ids = new Set(THEMES.map((theme) => theme.id));
    expect(ids.size).toBe(THEMES.length);
  });

  it('gives every theme exactly 6 neon and 6 building colours', () => {
    for (const theme of THEMES) {
      expect(theme.neon, `${theme.id} neon`).toHaveLength(6);
      expect(theme.building, `${theme.id} building`).toHaveLength(6);
      for (const colour of [...theme.neon, ...theme.building]) {
        expect(colour, `${theme.id} colour ${colour}`).toMatch(HEX);
      }
      // Neon colours must actually differ from each other.
      expect(new Set(theme.neon).size).toBe(6);
    }
  });

  it('fills every scalar colour field and the full ui palette', () => {
    for (const theme of THEMES) {
      for (const key of ['night', 'dusk', 'day', 'horizon'] as const) {
        expect(theme.sky[key], `${theme.id} sky.${key}`).toMatch(HEX);
      }
      for (const key of ['fog', 'road', 'sidewalk', 'water', 'waterGlow', 'ambient', 'moon'] as const) {
        expect(theme[key], `${theme.id} ${key}`).toMatch(HEX);
      }
      for (const key of ['bg', 'panel', 'text', 'muted', 'accent', 'border'] as const) {
        const value = theme.ui[key];
        expect(typeof value, `${theme.id} ui.${key}`).toBe('string');
        expect(value.length, `${theme.id} ui.${key}`).toBeGreaterThan(3);
      }
      expect(theme.ui.accent).toMatch(HEX);
      expect(theme.name.length).toBeGreaterThan(0);
    }
  });

  it('resolves themes by id and falls back to the first one', () => {
    expect(getTheme(THEMES[2].id).id).toBe(THEMES[2].id);
    expect(getTheme('does-not-exist').id).toBe(THEMES[0].id);
  });
});

describe('presets and options', () => {
  it('ships at least four presets that only reference known themes', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of PRESETS) {
      expect(THEMES.some((theme) => theme.id === preset.themeId)).toBe(true);
      expect(preset.time).toBeGreaterThanOrEqual(0);
      expect(preset.time).toBeLessThanOrEqual(24);
      expect(Number.isInteger(preset.weather)).toBe(true);
      expect(preset.weather).toBeGreaterThanOrEqual(0);
      expect(preset.weather).toBeLessThanOrEqual(4);
      expect(preset.name.length).toBeGreaterThan(0);
    }
  });

  it('offers one label per weather kind', () => {
    expect(WEATHER_OPTIONS.map((option) => option.kind)).toEqual([0, 1, 2, 3, 4]);
    expect(WEATHER_OPTIONS.every((option) => option.name.length > 0)).toBe(true);
  });

  it('has sane default quality settings', () => {
    expect(DEFAULT_QUALITY.bloom).toBe(true);
    expect(DEFAULT_QUALITY.bloomStrength).toBeGreaterThan(0.5);
    expect(DEFAULT_QUALITY.bloomStrength).toBeLessThanOrEqual(2);
    expect(DEFAULT_QUALITY.pixelRatioCap).toBeGreaterThanOrEqual(1);
    expect(DEFAULT_QUALITY.pixelRatioCap).toBeLessThanOrEqual(2);
    expect(DEFAULT_QUALITY.reflections).toBe(true);
  });
});

describe('readUrlState', () => {
  it('returns an empty patch for an empty or missing query', () => {
    expect(readUrlState('')).toEqual({});
    expect(readUrlState('?')).toEqual({});
  });

  it('parses a well formed query', () => {
    const parsed = readUrlState(`?seed=777&t=6.5&w=2&th=${THEMES[1].id}&auto=1&aw=0&orbit=1`);
    expect(parsed.seed).toBe(777);
    expect(parsed.time).toBeCloseTo(6.5, 6);
    expect(parsed.weather).toBe(2);
    expect(parsed.themeId).toBe(THEMES[1].id);
    expect(parsed.autoCycle).toBe(true);
    expect(parsed.autoWeather).toBe(false);
    expect(parsed.autoOrbit).toBe(true);
  });

  it('tolerates garbage without throwing or producing NaN', () => {
    const parsed = readUrlState('?seed=abc&t=NaN&w=fish&th=nope&auto=maybe&aw=&&&orbit===');
    expect(parsed.seed).toBeUndefined();
    expect(parsed.time).toBeUndefined();
    expect(parsed.weather).toBeUndefined();
    expect(parsed.themeId).toBeUndefined();
    expect(parsed.autoCycle).toBeUndefined();
    expect(parsed.autoWeather).toBeUndefined();
    expect(parsed.autoOrbit).toBeUndefined();
    for (const value of Object.values(parsed)) {
      expect(Number.isNaN(value)).toBe(false);
    }
  });

  it('clamps out-of-range values instead of failing', () => {
    expect(readUrlState('?t=99').time).toBe(24);
    expect(readUrlState('?t=-5').time).toBe(0);
    expect(readUrlState('?w=9').weather).toBe(4);
    expect(readUrlState('?w=-2').weather).toBe(0);
    expect(readUrlState('?seed=-4').seed).toBe(0);
    expect(readUrlState('?seed=12.7').seed).toBe(12);
  });

  it('drops unknown theme ids', () => {
    expect(readUrlState('?th=unknown').themeId).toBeUndefined();
    expect(readUrlState(`?th=${THEMES[3].id}`).themeId).toBe(THEMES[3].id);
  });
});

describe('state store', () => {
  it('round-trips through writeUrlState -> readUrlState', () => {
    const store = createStateStore();
    store.set({
      seed: 424242,
      time: 6.25,
      weather: 3,
      themeId: THEMES[2].id,
      autoCycle: false,
      autoWeather: true,
      autoOrbit: true,
    });
    writeUrlState(store.get());
    const readBack = readUrlState();
    const state = store.get();
    expect(readBack.seed).toBe(state.seed);
    expect(readBack.time).toBeCloseTo(state.time, 2);
    expect(readBack.weather).toBe(state.weather);
    expect(readBack.themeId).toBe(state.themeId);
    expect(readBack.autoCycle).toBe(state.autoCycle);
    expect(readBack.autoWeather).toBe(state.autoWeather);
    expect(readBack.autoOrbit).toBe(state.autoOrbit);
  });

  it('notifies subscribers with the changed keys only', () => {
    const store = createStateStore();
    const seen: (keyof AppState)[][] = [];
    const unsubscribe = store.subscribe((_state, changed) => seen.push([...changed]));
    store.set({ time: 9.5 });
    store.set({ time: 9.5 });
    store.set({ weather: 4, autoCycle: false });
    unsubscribe();
    store.set({ time: 10 });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual(['time']);
    expect(seen[1].sort()).toEqual(['autoCycle', 'weather']);
  });

  it('sanitises bad values coming from UI controls', () => {
    const store = createStateStore();
    store.set({ time: Number.NaN, weather: 12 as WeatherKind, seed: -1, themeId: 'nope' });
    const state = store.get();
    expect(Number.isNaN(state.time)).toBe(false);
    expect(state.weather).toBe(4);
    expect(state.seed).toBe(0);
    expect(state.themeId).toBe(THEMES[0].id);
  });

  it('keeps quality clamped', () => {
    const store = createStateStore();
    store.set({ quality: { ...DEFAULT_QUALITY, bloomStrength: 9, pixelRatioCap: 0.1 } });
    expect(store.get().quality.bloomStrength).toBe(2);
    expect(store.get().quality.pixelRatioCap).toBe(1);
  });
});
