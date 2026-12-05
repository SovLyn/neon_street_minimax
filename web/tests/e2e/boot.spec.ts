/**
 * Acceptance tests 1-4: boot, canvas rendering, the time slider and themes.
 *
 * The browser runs headless Chrome with SwiftShader (software WebGL) at about
 * 20-30 fps, so every wait is generous and no assertion depends on a frame
 * landing on an exact millisecond.
 */
import { expect, test } from '@playwright/test';

import {
  boot,
  captureFrame,
  dayFactor,
  diffRatio,
  neonLevel,
  setTimeSlider,
  timeOfDay,
} from './helpers';

test('1. the page boots, wasm initialises and the UI panel is present', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await boot(page);

  await expect(page.locator('[data-testid="panel"]')).toBeVisible();

  const snapshot = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return { ready: api.ready, version: api.version, state: api.getState() };
  });
  expect(snapshot.ready).toBe(true);
  expect(snapshot.version).toBe('1.0.0');
  expect(snapshot.state.seed).toBeGreaterThan(0);
  expect(snapshot.state.counts.signs).toBeGreaterThan(0);
  expect(snapshot.state.counts.lamps).toBeGreaterThan(0);
  expect(snapshot.state.photoMode).toBe(false);

  // Give the loop a few more frames: an uncaught error would surface here.
  await page.waitForTimeout(1200);
  expect(pageErrors).toEqual([]);
});

test('2. the canvas renders non-uniform pixels that change between night and day', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  await page.evaluate(() => window.__NEON__?.setTime(0));
  await page.waitForTimeout(500);
  const night = await captureFrame(page);

  await page.evaluate(() => window.__NEON__?.setTime(12));
  await page.waitForTimeout(500);
  const day = await captureFrame(page);

  // A black / single-colour frame decodes to 1 distinct colour and mean 0.
  expect(night.distinct, 'night frame must not be a flat fill').toBeGreaterThan(8);
  expect(day.distinct, 'day frame must not be a flat fill').toBeGreaterThan(8);
  expect(night.mean, 'night frame must not be black').toBeGreaterThan(2);
  expect(day.mean, 'day frame must not be black').toBeGreaterThan(2);

  // The sky, fog and neon must visibly change between midnight and noon.
  expect(diffRatio(night.pixels, day.pixels)).toBeGreaterThan(0.2);
  expect(day.mean, 'daytime is brighter than midnight').toBeGreaterThan(night.mean);
});

test('3. the UI time slider and setTime change dayFactor / neonLevel', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  // Move the real slider to the middle of the night.
  await setTimeSlider(page, 3);
  await expect.poll(() => timeOfDay(page), { timeout: 10_000 }).toBeCloseTo(3, 2);
  const nightFactor = await dayFactor(page);
  const nightNeon = await neonLevel(page);
  expect(nightFactor, '03:00 is night').toBeLessThan(0.2);
  expect(nightNeon, 'neon is strong at night').toBeGreaterThan(0.6);

  // Move it to mid-afternoon.
  await setTimeSlider(page, 15);
  await expect.poll(() => timeOfDay(page), { timeout: 10_000 }).toBeCloseTo(15, 2);
  const dayFactorNoon = await dayFactor(page);
  const dayNeon = await neonLevel(page);
  expect(dayFactorNoon, '15:00 is day').toBeGreaterThan(0.8);
  expect(dayNeon, 'neon is dimmed during the day').toBeLessThan(0.4);
  expect(dayFactorNoon).toBeGreaterThan(nightFactor);
  expect(dayNeon).toBeLessThan(nightNeon);

  // The debug API must agree with the slider.
  await page.evaluate(() => window.__NEON__?.setTime(0));
  await expect.poll(() => dayFactor(page), { timeout: 10_000 }).toBeLessThan(0.05);
  await page.evaluate(() => window.__NEON__?.setTime(12));
  await expect.poll(() => dayFactor(page), { timeout: 10_000 }).toBeGreaterThan(0.95);
});

test('4. switching theme through the UI changes the theme id and the rendered pixels', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  const before = await captureFrame(page);

  await page.locator('[data-testid="theme-matrix"]').click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().themeId;
        }),
      { timeout: 10_000 },
    )
    .toBe('matrix');

  // Two frames for the new theme + the CSS custom properties.
  await page.waitForTimeout(500);
  const after = await captureFrame(page);

  expect(diffRatio(before.pixels, after.pixels), 'theme must recolour the scene').toBeGreaterThan(0.2);
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--ns-accent').trim().toLowerCase(),
  );
  expect(accent).toBe('#39ff14');
});
