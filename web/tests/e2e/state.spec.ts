/**
 * Acceptance tests 5, 7, 9 and 10: weather, URL state round-trip, easter eggs
 * and seed changes.
 */
import { expect, test } from '@playwright/test';

import { boot, captureFrame, eggCount, queryParams } from './helpers';

test('5. selecting rain in the UI raises env.rain and spawns rain particles', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  const clear = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return { state: api.getState(), env: api.getEnv() };
  });
  expect(clear.state.weather).toBe(0);
  expect(clear.state.counts.rain).toBe(0);
  expect(clear.env.rain).toBeLessThan(0.01);

  await page.locator('[data-testid="weather-1"]').click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().weather;
        }),
      { timeout: 10_000 },
    )
    .toBe(1);

  // The Rust weather state machine ramps the intensity over a few seconds.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getEnv().rain;
        }),
      { timeout: 20_000, message: 'rain intensity never rose above zero' },
    )
    .toBeGreaterThan(0.05);

  const counts = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getState().counts;
  });
  expect(counts.rain).toBeGreaterThan(0);
});

test('7. URL state round-trips and follows UI changes', async ({ page }) => {
  await boot(page, '/?seed=12345&t=13&w=2&th=matrix&auto=0');

  const loaded = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getState();
  });
  expect(loaded.seed).toBe(12345);
  expect(loaded.weather).toBe(2);
  expect(loaded.themeId).toBe('matrix');
  expect(Math.abs(loaded.time - 13)).toBeLessThan(0.5);
  expect(loaded.autoCycle).toBe(false);

  // Change two things through the real UI: the theme and the weather.
  await page.locator('[data-testid="theme-sunset"]').click();
  await page.locator('[data-testid="weather-0"]').click();

  await expect
    .poll(async () => (await queryParams(page)).th, { timeout: 10_000 })
    .toBe('sunset');
  await expect
    .poll(async () => (await queryParams(page)).w, { timeout: 10_000 })
    .toBe('0');
  const query = await queryParams(page);
  expect(query.seed).toBe('12345');
  expect(Number(query.t)).toBeCloseTo(13, 1);

  // Reload: the URL must restore the state.
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const api = window.__NEON__;
      return api !== undefined && api.ready === true;
    },
    undefined,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(800);

  const restored = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getState();
  });
  expect(restored.seed).toBe(12345);
  expect(restored.weather).toBe(0);
  expect(restored.themeId).toBe('sunset');
  expect(Math.abs(restored.time - 13)).toBeLessThan(0.5);
  expect((await queryParams(page)).th).toBe('sunset');
});

test('9. the UFO and cat easter eggs toast and raise the UI egg counter', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  const start = await eggCount(page);
  const toasts = page.locator('[data-testid="toasts"]');

  await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    api.triggerEvent(0); // EVENT_UFO
  });
  await expect(toasts, 'the UFO toast must appear').toContainText('UFO 掠过街区上空', {
    timeout: 10_000,
  });
  const afterUfo = await eggCount(page);
  expect(afterUfo, 'the UFO egg counter must increase').toBeGreaterThan(start);

  await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    api.triggerEvent(1); // EVENT_CAT
  });
  await expect(toasts, 'the cat toast must appear').toContainText('一只猫窜过了街道', {
    timeout: 10_000,
  });
  const afterCat = await eggCount(page);
  expect(afterCat, 'the cat egg counter must increase').toBeGreaterThan(afterUfo);
});

test('10. setSeed rebuilds the block and it still renders', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await boot(page, '/?seed=4242&auto=0&w=0');
  const initial = await page.evaluate(() => window.__NEON__?.getState().seed ?? 0);
  expect(initial).toBe(4242);

  await page.evaluate(() => window.__NEON__?.setSeed(999));
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().seed;
        }),
      { timeout: 15_000 },
    )
    .toBe(999);

  await expect(page.locator('[data-testid="seed-value"]')).toHaveText('#999');
  await page.waitForTimeout(1200);

  const frame = await captureFrame(page);
  expect(frame.distinct, 'the rebuilt block must still render content').toBeGreaterThan(8);
  expect(frame.mean).toBeGreaterThan(2);
  expect(pageErrors).toEqual([]);
});
