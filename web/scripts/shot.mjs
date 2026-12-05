#!/usr/bin/env node
/**
 * Headless screenshot helper used during development and by QA.
 *
 *   node scripts/shot.mjs --url http://127.0.0.1:4173/ --out /tmp/shot.png
 *   node scripts/shot.mjs --out shot.png --wait 3000 --eval "window.__NEON__.setTime(12)"
 *
 * Requires a running server (`npm run preview` or `npm run dev`).
 * Uses the locally installed Chrome with software WebGL, so no browser
 * download is needed.
 */
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const url = opt('url', 'http://127.0.0.1:4173/');
const out = opt('out', 'shot.png');
const wait = Number(opt('wait', '1500'));
const width = Number(opt('w', '1280'));
const height = Number(opt('h', '720'));
const evalJs = opt('eval', '');
const readyTimeout = Number(opt('ready', '30000'));

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
  ],
});
const page = await browser.newPage({ viewport: { width, height } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

let ok = true;
try {
  await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
  await page.waitForFunction(() => window.__NEON__?.ready === true, undefined, {
    timeout: readyTimeout,
  });
  if (evalJs) {
    const result = await page.evaluate(evalJs);
    if (result !== undefined) console.log('eval ->', JSON.stringify(result));
  }
  await page.waitForTimeout(wait);
  await page.screenshot({ path: out });
  const state = await page.evaluate(() => window.__NEON__?.getState());
  console.log('state ->', JSON.stringify(state));
  console.log(`screenshot -> ${out}`);
} catch (err) {
  ok = false;
  console.error('FAILED:', err.message);
  try {
    await page.screenshot({ path: out });
    console.log(`screenshot (failure) -> ${out}`);
  } catch {
    /* ignore */
  }
} finally {
  if (logs.length) console.log(logs.slice(-40).join('\n'));
  await browser.close();
}
process.exit(ok ? 0 : 1);
