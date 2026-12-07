#!/usr/bin/env node
/**
 * Build the static web bundle that ships inside the Android app (and could be
 * deployed to any static host).
 *
 * Copies only runtime files into `www/`, which Capacitor then syncs into
 * `android/app/src/main/assets/public`.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'www');

const FILES = ['index.html', 'styles.css', 'manifest.webmanifest', 'sw.js'];
const DIRS = ['src', 'icons', 'assets'];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const file of FILES) {
  cpSync(resolve(ROOT, file), resolve(OUT, file));
}
for (const dir of DIRS) {
  cpSync(resolve(ROOT, dir), resolve(OUT, dir), { recursive: true });
}

/** @param {string} dir @returns {{files: number, bytes: number}} */
function measure(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = measure(full);
      files += nested.files;
      bytes += nested.bytes;
    } else {
      files += 1;
      bytes += statSync(full).size;
    }
  }
  return { files, bytes };
}

const { files, bytes } = measure(OUT);
console.log(`Web bundle ready: www/ — ${files} files, ${(bytes / 1024).toFixed(1)} KB`);
