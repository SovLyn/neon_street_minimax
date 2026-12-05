/**
 * Shared helpers for the end-to-end specs.
 *
 * Every assertion here is written against the public debug API described in
 * `docs/CONTRACT.md` section 6.3 and against the `data-testid` hooks the UI
 * exposes, never against internal module state.
 */
import type { Page } from '@playwright/test';

/** A decoded, downsampled frame returned by `window.__NEON__.capture()`. */
export interface FrameSample {
  /** Number of distinct RGB values in the 64 x 36 grid. */
  distinct: number;
  /** Mean luminance (0..255) of the grid. */
  mean: number;
  /** Quantised RGB values, row-major; used to diff two frames. */
  pixels: number[];
}

/** How many grid cells differ between two frames, as a 0..1 ratio. */
export function diffRatio(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 1;
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++;
  return changed / a.length;
}

/** Navigate, wait for wasm + the first rendered frame, then let it settle. */
export async function boot(page: Page, path = '/'): Promise<void> {
  await page.goto(path, { waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const api = window.__NEON__;
      return api !== undefined && api.ready === true;
    },
    undefined,
    { timeout: 60_000 },
  );
  // Software WebGL runs at ~20-30 fps; two or three frames are plenty.
  await page.waitForTimeout(900);
}

/**
 * Render one frame through the debug API and decode it into a small grid.
 *
 * The debug API returns a `data:` URL from `canvas.toDataURL`, so the image is
 * same-origin and safe to draw into a 2D canvas.
 */
export async function captureFrame(page: Page): Promise<FrameSample> {
  return page.evaluate(async () => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    const dataUrl = api.capture();
    const image = new Image();
    image.src = dataUrl;
    await image.decode();

    const width = 64;
    const height = 36;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('2D canvas context is unavailable');
    context.drawImage(image, 0, 0, width, height);

    const data = context.getImageData(0, 0, width, height).data;
    const pixels: number[] = [];
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const red = data[i];
      const green = data[i + 1];
      const blue = data[i + 2];
      pixels.push((red << 16) | (green << 8) | blue);
      sum += (red + green + blue) / 3;
    }
    return {
      distinct: new Set<number>(pixels).size,
      mean: sum / pixels.length,
      pixels,
    };
  });
}

/** Drive the real time slider exactly like a user would (`input` event). */
export async function setTimeSlider(page: Page, hours: number): Promise<void> {
  await page.locator('[data-testid="time-slider"]').evaluate((element, value) => {
    const input = element as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, hours);
}

/** Current `env.timeOfDay` from the simulation. */
export async function timeOfDay(page: Page): Promise<number> {
  return page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getEnv().timeOfDay;
  });
}

/** `env.dayFactor` from the simulation. */
export async function dayFactor(page: Page): Promise<number> {
  return page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getEnv().dayFactor;
  });
}

/** `env.neonLevel` from the simulation. */
export async function neonLevel(page: Page): Promise<number> {
  return page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getEnv().neonLevel;
  });
}

/** Read the parsed query string of the current URL. */
export async function queryParams(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search)));
}

/** Read the integer part of the UI egg counter (`"2/5"` -> `2`). */
export async function eggCount(page: Page): Promise<number> {
  const text = (await page.locator('[data-testid="egg-count"]').textContent()) ?? '0/5';
  const parsed = Number.parseInt(text.split('/')[0], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}
