#!/usr/bin/env node
/**
 * Full build: Rust/WASM -> TypeScript typecheck -> unit tests -> production
 * bundle in `web/dist`.
 *
 *   node scripts/build.mjs            # build + typecheck + unit tests
 *   node scripts/build.mjs --no-test  # skip the unit tests
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const web = join(repoRoot, 'web');
const skipTest = process.argv.includes('--no-test');

function run(cmd, args, cwd) {
  console.log(`\n> ${cmd} ${args.join(' ')}  (cwd: ${cwd})`);
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) {
    console.error(`\nstep failed: ${cmd} ${args.join(' ')}`);
    process.exit(res.status ?? 1);
  }
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

run(process.execPath, [join(web, 'scripts', 'build-wasm.mjs')], repoRoot);
if (!existsSync(join(web, 'node_modules'))) run(npm, ['ci'], web);
run(npm, ['run', 'typecheck'], web);
if (!skipTest) run(npm, ['run', 'test'], web);
run(npm, ['run', 'build'], web);

console.log(`\nDone. Static site in ${join(web, 'dist')}`);
