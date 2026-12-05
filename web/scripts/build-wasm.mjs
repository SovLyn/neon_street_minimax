#!/usr/bin/env node
/**
 * Build the Rust/WASM simulation core into `web/src/wasm/`.
 *
 * Requires `wasm-pack` (https://rustwasm.github.io/wasm-pack/installer/).
 * Lookup order: $WASM_PACK, `wasm-pack` on PATH, ~/.cargo/bin, ~/.local/bin.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const outDir = join(repoRoot, 'web', 'src', 'wasm');

function findWasmPack() {
  const candidates = [
    process.env.WASM_PACK,
    'wasm-pack',
    join(homedir(), '.cargo', 'bin', 'wasm-pack'),
    join(homedir(), '.cargo', 'bin', 'wasm-pack.exe'),
    join(homedir(), '.local', 'bin', 'wasm-pack'),
    join(homedir(), '.local', 'bin', 'wasm-pack.exe'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === 'wasm-pack') return c;
    if (existsSync(c)) return c;
  }
  return 'wasm-pack';
}

const args = [
  'build',
  '--target',
  'web',
  '--release',
  '--out-dir',
  outDir,
  '--out-name',
  'neon_sim',
];

const bin = findWasmPack();
const res = spawnSync(bin, args, { cwd: repoRoot, stdio: 'inherit', shell: false });
if (res.error) {
  console.error(
    `\nCould not run "${bin}". Install wasm-pack:\n` +
      '  cargo install wasm-pack\n' +
      'or download a release from https://github.com/rustwasm/wasm-pack/releases\n',
  );
  process.exit(1);
}
process.exit(res.status ?? 1);
