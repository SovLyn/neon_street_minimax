/**
 * Acceptance test 6: the three click interactions (sign, lamp, water).
 *
 * Screen positions come from the debug API, exactly as a QA user would use it.
 */
import { expect, test } from '@playwright/test';

import { boot } from './helpers';

test('6a. clicking a neon sign triggers its glitch feedback', async ({ page }) => {
  await boot(page, '/?auto=0&w=0');

  const sign = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    const state = api.getState();
    const lampPoints: { x: number; y: number }[] = [];
    for (let id = 0; id < state.counts.lamps; id++) {
      const lamp = api.getLampScreenPos(id);
      if (lamp.visible) lampPoints.push({ x: lamp.x, y: lamp.y });
    }
    for (let id = 0; id < state.counts.signs; id++) {
      const p = api.getSignScreenPos(id);
      if (!p.visible) continue;
      // Stay clear of the UI panel (right) and of lamp heads so the click
      // definitely lands on a sign.
      if (p.x < 110 || p.x > 880 || p.y < 90 || p.y > 620) continue;
      if (lampPoints.some((l) => Math.hypot(l.x - p.x, l.y - p.y) < 40)) continue;
      return { id, x: p.x, y: p.y };
    }
    return null;
  });
  if (sign === null) throw new Error('no clickable sign is on screen');
  await expect(page.locator('[data-testid="panel"]')).toBeVisible();

  const glitchBefore = await page.evaluate(
    (id) => window.__NEON__?.getSignGlitch(id) ?? 0,
    sign.id,
  );
  await page.mouse.click(sign.x, sign.y);
  await expect
    .poll(() => page.evaluate((id) => window.__NEON__?.getSignGlitch(id) ?? 0, sign.id), {
      timeout: 8_000,
      message: `sign #${sign.id} at (${sign.x.toFixed(1)}, ${sign.y.toFixed(1)}) never glitched (before ${glitchBefore})`,
    })
    .toBeGreaterThan(0.1);
});

test('6b. clicking a street lamp toggles it', async ({ page }) => {
  // NOTE (known app defect, 2025-12): `app.ts#getLampScreenPos` projects the
  // top of the pole, while `scene/world/lamps.ts` makes only the lamp head
  // (armLen 1.6-2.2 m towards the road) pickable. The click below therefore
  // falls ~20 px short and no lamp flips. The assertion is intentionally kept:
  // the CONTRACT says the debug API returns the position of the interactive
  // lamp, and fixing the projection (or making the pole pickable) fixes it.
  await boot(page, '/?auto=0&w=0');

  const lamp = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    for (let id = 0; id < api.getState().counts.lamps; id++) {
      const p = api.getLampScreenPos(id);
      if (!p.visible) continue;
      if (p.x < 110 || p.x > 880 || p.y < 90 || p.y > 620) continue;
      return { id, x: p.x, y: p.y };
    }
    return null;
  });
  if (lamp === null) throw new Error('no clickable lamp is on screen');

  const before = await page.evaluate((id) => window.__NEON__?.getLampOn(id) ?? false, lamp.id);

  // Hovering records whether the API position is over a pickable at all.
  await page.mouse.move(lamp.x, lamp.y);
  await page.waitForTimeout(300);
  const cursor = await page.evaluate(
    () => (document.querySelector('#stage') as HTMLElement | null)?.style.cursor ?? '',
  );

  await page.mouse.click(lamp.x, lamp.y);
  await expect
    .poll(() => page.evaluate((id) => window.__NEON__?.getLampOn(id) ?? false, lamp.id), {
      timeout: 6_000,
      message: `lamp #${lamp.id} at (${lamp.x.toFixed(1)}, ${lamp.y.toFixed(1)}) did not toggle; hover cursor was "${cursor}"`,
    })
    .not.toBe(before);
});

test('6c. clicking the canal water adds a ripple', async ({ page }) => {
  // NOTE (known gap, 2025-12): `web/src/render/index.ts` is still the stub
  // implementation of `createReflectiveSurfaces`, which returns an empty
  // `pickables` array and never creates a water mesh. Raycasting over the
  // canal therefore finds nothing and `clickWater` is never called. The
  // assertion stays: a clickable canal is part of the acceptance criteria.
  await boot(page, '/?auto=0&w=0');

  const point = await page.evaluate(() => {
    const api = window.__NEON__;
    if (api === undefined) throw new Error('window.__NEON__ is not available');
    // The canal spans x in [-130, 130], z in [12, 36] (CONTRACT.md section 1).
    for (const [x, z] of [
      [0, 14],
      [15, 14],
      [-15, 14],
      [0, 18],
      [15, 18],
      [30, 14],
      [-30, 14],
    ]) {
      const p = api.getWaterScreenPos(x, z);
      if (!p.visible) continue;
      if (p.x < 110 || p.x > 880 || p.y < 90 || p.y > 680) continue;
      return { x: p.x, y: p.y, worldX: x, worldZ: z };
    }
    return null;
  });
  if (point === null) throw new Error('no visible canal point is on screen');

  const before = await page.evaluate(() => window.__NEON__?.rippleCount() ?? 0);
  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => page.evaluate(() => window.__NEON__?.rippleCount() ?? 0), {
      timeout: 6_000,
      message: `water click at world (${point.worldX}, ${point.worldZ}) / screen (${point.x.toFixed(1)}, ${point.y.toFixed(1)}) added no ripple (before ${before})`,
    })
    .toBeGreaterThan(before);
});
