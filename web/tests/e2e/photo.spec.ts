/**
 * Acceptance test 8: photo mode hides the UI, pauses the simulation and
 * exports a PNG.
 */
import { stat } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { boot } from './helpers';

test('8. photo mode hides the UI, pauses the clock and downloads a PNG', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await boot(page, '/?seed=12345&t=13&auto=0&w=0');
  const panel = page.locator('[data-testid="panel"]');
  await expect(panel).toHaveCSS('opacity', '1');

  await page.locator('[data-testid="photo-toggle"]').click();

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().photoMode;
        }),
      { timeout: 10_000 },
    )
    .toBe(true);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().paused;
        }),
      { timeout: 10_000 },
    )
    .toBe(true);

  // The panel is faded out (opacity 0, pointer-events none) rather than
  // display:none, which still means it is not visible to the user.
  await expect(panel).toHaveClass(/is-hidden/);
  await expect(panel).toHaveCSS('opacity', '0');
  await expect(panel).toHaveCSS('pointer-events', 'none');

  const simTimeBefore = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getEnv().simTime;
  });
  await page.waitForTimeout(1500);
  const simTimeAfter = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    return api.getEnv().simTime;
  });
  expect(simTimeAfter, 'photo mode must pause simTime').toBeCloseTo(simTimeBefore, 5);

  const exportButton = page.locator('[data-testid="photo-export"]');
  await expect(exportButton).toBeVisible();
  const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
  await exportButton.click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/^neon-street-12345-\d{4}\.png$/);
  const filePath = await download.path();
  if (filePath === null) throw new Error('the PNG download has no local path');
  const file = await stat(filePath);
  expect(file.size, 'the exported PNG must not be empty').toBeGreaterThan(1000);

  // Esc leaves photo mode and brings the panel back.
  await page.keyboard.press('Escape');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = window.__NEON__;
          if (api === undefined) throw new Error('window.__NEON__ is not available');
          return api.getState().photoMode;
        }),
      { timeout: 10_000 },
    )
    .toBe(false);
  await expect(panel).toHaveCSS('opacity', '1');

  expect(pageErrors).toEqual([]);
});
