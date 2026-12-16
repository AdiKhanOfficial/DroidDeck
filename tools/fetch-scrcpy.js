#!/usr/bin/env node
'use strict';

/**
 * Downloads the scrcpy mirroring engine into tools/scrcpy.
 *
 * DroidDeck mirrors the phone with scrcpy (https://github.com/Genymobile/scrcpy),
 * which is redistributed under Apache-2.0. The binaries are NOT committed to this
 * repo — run `npm run setup` (or `node tools/fetch-scrcpy.js`) once after cloning,
 * and before building an installer. Idempotent: skips the download if already present.
 *
 * Override the version with:  SCRCPY_VERSION=v5.1 node tools/fetch-scrcpy.js
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawnSync } = require('child_process');
const os = require('os');

const VERSION = process.env.SCRCPY_VERSION || 'v5.1';
const DEST = path.join(__dirname, 'scrcpy');
const TMP = path.join(os.tmpdir(), `scrcpy-${VERSION}-${Date.now()}.zip`);

function assetName() {
  if (process.platform === 'win32') return `scrcpy-win64-${VERSION}.zip`;
  // macOS / Linux users typically install scrcpy via brew / apt; the app also
  // auto-detects a system scrcpy. Windows is the packaged target.
  return null;
}

function log(msg) { process.stdout.write(`[fetch-scrcpy] ${msg}\n`); }

function download(url, file, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('Too many redirects'));
    https.get(url, { headers: { 'User-Agent': 'DroidDeck-setup' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(download(res.headers.location, file, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const out = fs.createWriteStream(file);
      res.pipe(out);
      out.on('finish', () => out.close(resolve));
      out.on('error', reject);
    }).on('error', reject);
  });
}

function unzip(zip, destParent) {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      `Expand-Archive -Path "${zip}" -DestinationPath "${destParent}" -Force`], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('Expand-Archive failed');
  } else {
    const r = spawnSync('unzip', ['-o', zip, '-d', destParent], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('unzip failed (install `unzip`)');
  }
}

(async () => {
  const exe = process.platform === 'win32' ? 'scrcpy.exe' : 'scrcpy';
  if (fs.existsSync(path.join(DEST, exe))) {
    log(`scrcpy already present in ${DEST} — nothing to do.`);
    return;
  }

  const name = assetName();
  if (!name) {
    log(`No bundled build for ${process.platform}. Install scrcpy with your package`);
    log('manager (brew install scrcpy / apt install scrcpy) — DroidDeck auto-detects it.');
    return;
  }

  const url = `https://github.com/Genymobile/scrcpy/releases/download/${VERSION}/${name}`;
  log(`Downloading ${name} …`);
  await download(url, TMP);

  const parent = path.join(os.tmpdir(), `scrcpy-extract-${Date.now()}`);
  fs.mkdirSync(parent, { recursive: true });
  log('Extracting …');
  unzip(TMP, parent);

  // The archive contains a single top-level folder (scrcpy-win64-vX.Y)
  const inner = fs.readdirSync(parent).map((d) => path.join(parent, d)).find((p) => fs.statSync(p).isDirectory());
  if (!inner) throw new Error('Unexpected archive layout');

  fs.rmSync(DEST, { recursive: true, force: true });
  fs.renameSync(inner, DEST);
  try { fs.rmSync(TMP, { force: true }); fs.rmSync(parent, { recursive: true, force: true }); } catch { /* ignore */ }

  log(`Done → ${DEST}`);
})().catch((e) => {
  process.stderr.write(`[fetch-scrcpy] ERROR: ${e.message}\n`);
  process.exit(1);
});
