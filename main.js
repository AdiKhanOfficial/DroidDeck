'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

let mainWindow = null;

// ---------------------------------------------------------------------------
// Config (stores the user-selected adb path)
// ---------------------------------------------------------------------------
function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  try {
    fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
  } catch (e) {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// ADB resolution
// ---------------------------------------------------------------------------
// Scan winget's package store for Google platform-tools (adb installed via winget)
function wingetAdbPaths() {
  const out = [];
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pkgRoot = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const d of fs.readdirSync(pkgRoot)) {
      if (/^Google\.PlatformTools/i.test(d)) {
        out.push(path.join(pkgRoot, d, 'platform-tools', 'adb.exe'));
      }
    }
  } catch { /* no winget */ }
  out.push(path.join(local, 'Microsoft', 'WinGet', 'Links', 'adb.exe'));
  return out;
}

function candidatePaths() {
  const home = os.homedir();
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const list = [
    // scrcpy ships its own adb — reuse it so there's a single adb server
    path.join(scrcpyDir(), 'adb.exe'),
    path.join(home, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', exe),
    path.join(home, 'Android', 'Sdk', 'platform-tools', exe),
    path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', exe),
    ...(process.platform === 'win32' ? wingetAdbPaths() : []),
    'C:\\Android\\platform-tools\\adb.exe',
    'C:\\platform-tools\\adb.exe',
    path.join(home, 'scoop', 'apps', 'adb', 'current', 'adb.exe'),
    '/usr/local/bin/adb',
    '/usr/bin/adb',
    '/opt/homebrew/bin/adb'
  ];
  if (process.env.ANDROID_HOME) {
    list.unshift(path.join(process.env.ANDROID_HOME, 'platform-tools', exe));
  }
  if (process.env.ANDROID_SDK_ROOT) {
    list.unshift(path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', exe));
  }
  return list;
}

// ---------------------------------------------------------------------------
// scrcpy resolution (bundled in tools/scrcpy, or detected / user-set)
// ---------------------------------------------------------------------------
function scrcpyDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'scrcpy')
    : path.join(__dirname, 'tools', 'scrcpy');
}
function scrcpyExeName() {
  return process.platform === 'win32' ? 'scrcpy.exe' : 'scrcpy';
}
function bundledScrcpy() {
  const p = path.join(scrcpyDir(), scrcpyExeName());
  try { return fs.existsSync(p) ? p : null; } catch { return null; }
}

let cachedScrcpy = null;

async function resolveScrcpy() {
  const cfg = readConfig();
  if (cfg.scrcpyPath && fs.existsSync(cfg.scrcpyPath)) { cachedScrcpy = cfg.scrcpyPath; return cachedScrcpy; }
  const b = bundledScrcpy();
  if (b) { cachedScrcpy = b; return cachedScrcpy; }
  const onPath = await run(scrcpyExeName(), ['--version'], 4000);
  if (onPath.ok) { cachedScrcpy = scrcpyExeName(); return cachedScrcpy; }
  const home = os.homedir();
  const cands = [
    path.join(home, 'scoop', 'apps', 'scrcpy', 'current', 'scrcpy.exe'),
    'C:\\ProgramData\\chocolatey\\lib\\scrcpy\\tools\\scrcpy.exe',
    'C:\\scrcpy\\scrcpy.exe',
    '/usr/local/bin/scrcpy', '/usr/bin/scrcpy', '/opt/homebrew/bin/scrcpy'
  ];
  for (const p of cands) {
    try { if (fs.existsSync(p)) { cachedScrcpy = p; return cachedScrcpy; } } catch { /* ignore */ }
  }
  cachedScrcpy = null;
  return null;
}

function run(file, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
        stdout: (stdout || '').toString(),
        stderr: (stderr || '').toString(),
        error: err ? err.message : null
      });
    });
  });
}

let cachedAdb = null;

async function resolveAdb() {
  // 1. user-configured path
  const cfg = readConfig();
  if (cfg.adbPath && fs.existsSync(cfg.adbPath)) {
    cachedAdb = cfg.adbPath;
    return cachedAdb;
  }
  // 2. adb on PATH
  const onPath = await run(process.platform === 'win32' ? 'adb.exe' : 'adb', ['version'], 5000);
  if (onPath.ok) {
    cachedAdb = process.platform === 'win32' ? 'adb.exe' : 'adb';
    return cachedAdb;
  }
  // 3. common locations
  for (const p of candidatePaths()) {
    try {
      if (fs.existsSync(p)) {
        cachedAdb = p;
        return cachedAdb;
      }
    } catch {
      /* ignore */
    }
  }
  cachedAdb = null;
  return null;
}

async function adb(args, timeout) {
  const bin = cachedAdb || (await resolveAdb());
  if (!bin) {
    return { ok: false, code: -1, stdout: '', stderr: '', error: 'ADB not found' };
  }
  return run(bin, args, timeout);
}

function deviceArgs(serial, rest) {
  return serial ? ['-s', serial, ...rest] : rest;
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------
function parseDevices(out) {
  const lines = out.split(/\r?\n/).slice(1); // drop "List of devices attached"
  const devices = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/\s+/);
    const serial = parts[0];
    const state = parts[1];
    const info = {};
    for (let i = 2; i < parts.length; i++) {
      const kv = parts[i].split(':');
      if (kv.length === 2) info[kv[0]] = kv[1];
    }
    devices.push({ serial, state, model: info.model || '', product: info.product || '' });
  }
  return devices;
}

function parseUsers(out) {
  const users = [];
  const re = /UserInfo\{(\d+):([^:]*):([0-9a-fA-F]+)\}(?:\s+(\w+))?/g;
  let m;
  while ((m = re.exec(out)) !== null) {
    const id = parseInt(m[1], 10);
    const name = m[2];
    const flags = parseInt(m[3], 16);
    const running = (m[4] || '').toLowerCase() === 'running';
    users.push({ id, name, flags, running });
  }
  return users;
}

function parseMaxUsers(out) {
  const m = out.match(/Maximum supported users:\s*(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

// Which users have ADB-switching blocked (no_debugging_features in effect)?
function parseBlockedUsers(dumpsysOut) {
  const blocked = new Set();
  const chunks = String(dumpsysOut).split(/UserInfo\{/);
  for (const c of chunks) {
    const idm = c.match(/^(\d+):/);
    if (!idm) continue;
    // only the detail block carries restriction listings
    if (/Effective restrictions:[\s\S]*?no_debugging_features/.test(c)) {
      blocked.add(parseInt(idm[1], 10));
    }
  }
  return blocked;
}

// Map userId -> managing admin label (Family Link / managed) from `dpm list-owners`
function parseOwners(ownersOut) {
  const map = new Map();
  const re = /User\s+(\d+):\s*admin=([^\s,/]+)[^\n]*?(ProfileOwner|DeviceOwner)/g;
  let m;
  while ((m = re.exec(String(ownersOut))) !== null) {
    const id = parseInt(m[1], 10);
    const admin = m[2];
    let label = m[3] === 'DeviceOwner' ? 'Managed device' : 'Managed';
    if (/supervision|\.kids/i.test(admin)) label = 'Family Link';
    map.set(id, label);
  }
  return map;
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------
ipcMain.handle('adb:status', async () => {
  const bin = await resolveAdb();
  if (!bin) return { found: false, path: null, version: null };
  const v = await adb(['version'], 5000);
  const line = (v.stdout.split(/\r?\n/)[0] || '').trim();
  return { found: true, path: bin, version: line };
});

ipcMain.handle('adb:setPath', async (_e, p) => {
  if (!p || !fs.existsSync(p)) return { ok: false, error: 'Path does not exist' };
  const cfg = readConfig();
  cfg.adbPath = p;
  writeConfig(cfg);
  cachedAdb = p;
  const v = await adb(['version'], 5000);
  return { ok: v.ok, version: (v.stdout.split(/\r?\n/)[0] || '').trim(), error: v.ok ? null : 'Not a valid adb binary' };
});

ipcMain.handle('adb:browse', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select adb executable',
    properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'adb', extensions: ['exe'] }] : [{ name: 'All', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  return { canceled: false, path: res.filePaths[0] };
});

ipcMain.handle('devices:list', async () => {
  const r = await adb(['devices', '-l']);
  if (!r.ok && !r.stdout) return { ok: false, error: r.error || r.stderr, devices: [] };
  return { ok: true, devices: parseDevices(r.stdout) };
});

ipcMain.handle('device:info', async (_e, serial) => {
  const info = {};
  const g = async (prop) => (await adb(deviceArgs(serial, ['shell', 'getprop', prop]))).stdout.trim();
  info.brand = await g('ro.product.brand');
  info.model = await g('ro.product.model');
  info.marketName = await g('ro.vendor.oplus.market.name');
  info.android = await g('ro.build.version.release');
  info.sdk = await g('ro.build.version.sdk');
  info.manufacturer = await g('ro.product.manufacturer');
  info.securityPatch = await g('ro.build.version.security_patch');
  info.abi = await g('ro.product.cpu.abi');
  info.buildId = await g('ro.build.display.id');
  const mu = await adb(deviceArgs(serial, ['shell', 'pm', 'get-max-users']));
  info.maxUsers = parseMaxUsers(mu.stdout);
  const sw = await adb(deviceArgs(serial, ['shell', 'settings', 'get', 'global', 'user_switcher_enabled']));
  info.switcher = sw.stdout.trim() === '1';
  return info;
});

ipcMain.handle('users:list', async (_e, serial) => {
  const r = await adb(deviceArgs(serial, ['shell', 'pm', 'list', 'users']));
  if (!r.ok) return { ok: false, error: r.stderr || r.error, users: [], current: null };
  const users = parseUsers(r.stdout);
  const cur = await adb(deviceArgs(serial, ['shell', 'am', 'get-current-user']));
  const current = cur.ok ? parseInt(cur.stdout.trim(), 10) : null;
  // Detect which users ADB cannot switch to (supervised / managed profiles)
  let blocked = new Set();
  let owners = new Map();
  try {
    const d = await adb(deviceArgs(serial, ['shell', 'dumpsys', 'user']), 15000);
    if (d.ok) blocked = parseBlockedUsers(d.stdout);
    const o = await adb(deviceArgs(serial, ['shell', 'dpm', 'list-owners']), 10000);
    if (o.ok) owners = parseOwners(o.stdout);
  } catch (_) { /* best-effort */ }
  users.forEach((u) => {
    u.managedBy = owners.get(u.id) || null;
    u.adbSwitchable = !blocked.has(u.id);
  });
  return { ok: true, users, current };
});

ipcMain.handle('users:create', async (_e, serial, name) => {
  const clean = String(name || '').trim();
  if (!clean) return { ok: false, error: 'Name is required' };
  const r = await adb(deviceArgs(serial, ['shell', 'pm', 'create-user', clean]));
  const idMatch = r.stdout.match(/id\s+(\d+)/i);
  if (/Success/i.test(r.stdout)) {
    return { ok: true, id: idMatch ? parseInt(idMatch[1], 10) : null };
  }
  return { ok: false, error: (r.stdout + ' ' + r.stderr).trim() || 'Failed to create user' };
});

ipcMain.handle('users:switch', async (_e, serial, id) => {
  const r = await adb(deviceArgs(serial, ['shell', 'am', 'switch-user', String(id)]));
  // am switch-user prints nothing on success; verify
  const cur = await adb(deviceArgs(serial, ['shell', 'am', 'get-current-user']));
  const current = cur.ok ? parseInt(cur.stdout.trim(), 10) : null;
  if (current === Number(id)) return { ok: true, current };
  const raw = (r.stderr || r.stdout || '').trim();
  // Supervised / managed profiles block ADB switching by design (Family Link etc.)
  if (/SecurityException|does not have permission to access user|no_debugging_features/i.test(raw)) {
    return {
      ok: false,
      blocked: true,
      error: 'This profile is supervised/managed (e.g. Family Link), so it blocks switching over ADB. Switch to it directly on the phone — pull down Quick Settings and tap the user icon.',
      current
    };
  }
  return { ok: false, error: raw || 'Switch did not take effect', current };
});

ipcMain.handle('users:remove', async (_e, serial, id) => {
  if (Number(id) === 0) return { ok: false, error: 'The owner (user 0) cannot be removed' };
  const r = await adb(deviceArgs(serial, ['shell', 'pm', 'remove-user', String(id)]));
  if (/Success/i.test(r.stdout) || (r.ok && !r.stderr)) return { ok: true };
  return { ok: false, error: (r.stdout + ' ' + r.stderr).trim() || 'Failed to remove user' };
});

ipcMain.handle('switcher:set', async (_e, serial, enabled) => {
  const r = await adb(deviceArgs(serial, ['shell', 'settings', 'put', 'global', 'user_switcher_enabled', enabled ? '1' : '0']));
  return { ok: r.ok, error: r.ok ? null : (r.stderr || r.error) };
});

// ---------------------------------------------------------------------------
// Apps (packages)
// ---------------------------------------------------------------------------
function parsePkgList(out) {
  const set = new Set();
  out.split(/\r?\n/).forEach((l) => {
    const m = l.trim().match(/^package:(.+)$/);
    if (m) set.add(m[1].trim());
  });
  return set;
}

function isCritical(pkg) {
  const p = (pkg || '').toLowerCase();
  const exact = [
    'android', 'com.android.systemui', 'com.android.settings', 'com.android.phone',
    'com.android.providers.settings', 'com.android.providers.telephony',
    'com.android.server.telecom', 'com.google.android.gms', 'com.google.android.gsf',
    'com.android.vending', 'com.android.shell', 'com.android.keychain'
  ];
  if (exact.includes(p)) return true;
  return /(systemui|inputmethod|launcher|packageinstaller|com\.android\.providers\.|permissioncontroller|com\.android\.bluetooth|telephony|telecom)/.test(p);
}

ipcMain.handle('apps:list', async (_e, serial) => {
  const q = async (args) =>
    parsePkgList((await adb(deviceArgs(serial, ['shell', 'pm', 'list', 'packages', ...args]), 30000)).stdout);
  const enabled = await q(['-e']);
  const disabled = await q(['-d']);
  const system = await q(['-s']);
  const all = await q(['-u']);
  const installed = new Set([...enabled, ...disabled]);
  const apps = [];
  installed.forEach((pkg) => {
    apps.push({ package: pkg, system: system.has(pkg), enabled: enabled.has(pkg), removed: false, critical: isCritical(pkg) });
  });
  all.forEach((pkg) => {
    if (!installed.has(pkg)) apps.push({ package: pkg, system: system.has(pkg), enabled: false, removed: true, critical: isCritical(pkg) });
  });
  apps.sort((a, b) => a.package.localeCompare(b.package));
  return { ok: true, apps };
});

ipcMain.handle('apps:setEnabled', async (_e, serial, pkg, enable) => {
  if (!enable && isCritical(pkg)) return { ok: false, error: 'Blocked: this looks like a critical system component. Disabling it could break the phone.' };
  const cmd = enable ? ['shell', 'pm', 'enable', pkg] : ['shell', 'pm', 'disable-user', '--user', '0', pkg];
  const r = await adb(deviceArgs(serial, cmd));
  const out = (r.stdout + ' ' + r.stderr);
  if (/new state|enabled|disabled/i.test(out)) return { ok: true };
  return { ok: false, error: out.trim() || 'Failed' };
});

ipcMain.handle('apps:uninstall', async (_e, serial, pkg) => {
  if (isCritical(pkg)) return { ok: false, error: 'Blocked: critical system component.' };
  const r = await adb(deviceArgs(serial, ['shell', 'pm', 'uninstall', '-k', '--user', '0', pkg]));
  if (/Success/i.test(r.stdout)) return { ok: true };
  return { ok: false, error: (r.stdout + ' ' + r.stderr).trim() || 'Failed' };
});

ipcMain.handle('apps:reinstall', async (_e, serial, pkg) => {
  const r = await adb(deviceArgs(serial, ['shell', 'cmd', 'package', 'install-existing', pkg]));
  if (/installed|Success/i.test(r.stdout)) return { ok: true };
  return { ok: false, error: (r.stdout + ' ' + r.stderr).trim() || 'Failed' };
});

// ---------------------------------------------------------------------------
// Running services (grouped by app)
// ---------------------------------------------------------------------------
ipcMain.handle('services:list', async (_e, serial) => {
  const r = await adb(deviceArgs(serial, ['shell', 'dumpsys', 'activity', 'services']), 30000);
  const map = new Map();
  const re = /ServiceRecord\{[0-9a-fA-F]+ u(\d+) ([a-zA-Z0-9_.]+)\/([^} ]+)\}/g;
  let m;
  while ((m = re.exec(r.stdout)) !== null) {
    const pkg = m[2];
    let svc = m[3];
    if (svc.startsWith(pkg)) svc = svc.slice(pkg.length); // relative class
    if (!map.has(pkg)) map.set(pkg, new Set());
    map.get(pkg).add(svc);
  }
  const sys = parsePkgList((await adb(deviceArgs(serial, ['shell', 'pm', 'list', 'packages', '-s']))).stdout);
  const dis = parsePkgList((await adb(deviceArgs(serial, ['shell', 'pm', 'list', 'packages', '-d']))).stdout);
  const services = [];
  for (const [pkg, set] of map) {
    services.push({
      package: pkg, services: [...set], count: set.size,
      system: sys.has(pkg), enabled: !dis.has(pkg), critical: isCritical(pkg)
    });
  }
  services.sort((a, b) => b.count - a.count || a.package.localeCompare(b.package));
  return { ok: true, services };
});

ipcMain.handle('services:forceStop', async (_e, serial, pkg) => {
  if (isCritical(pkg)) return { ok: false, error: 'Blocked: critical system component.' };
  const r = await adb(deviceArgs(serial, ['shell', 'am', 'force-stop', pkg]));
  return { ok: r.ok, error: r.ok ? null : (r.stderr || r.error || 'Failed') };
});

// ---------------------------------------------------------------------------
// Screen mirroring (scrcpy) + quick device controls
// ---------------------------------------------------------------------------
const mirrors = new Map(); // serial -> ChildProcess

function buildScrcpyArgs(serial, opts = {}) {
  const a = [];
  if (serial) a.push('-s', serial);
  if (opts.alwaysOnTop) a.push('--always-on-top');
  if (opts.fullscreen) a.push('--fullscreen');
  if (opts.screenOff) a.push('--turn-screen-off');
  if (opts.stayAwake) a.push('--stay-awake');
  if (opts.noAudio) a.push('--no-audio');
  if (opts.noControl) a.push('--no-control');
  const sz = Number(opts.maxSize);
  if (sz && sz > 0) a.push('--max-size', String(sz));
  if (opts.bitrate) a.push('--video-bit-rate', String(opts.bitrate));
  a.push('--window-title', opts.title || 'DroidDeck Mirror');
  return a;
}

ipcMain.handle('scrcpy:status', async () => {
  const bin = await resolveScrcpy();
  if (!bin) return { found: false, path: null, version: null, bundled: false };
  const v = await run(bin, ['--version'], 5000);
  const line = (v.stdout.split(/\r?\n/)[0] || '').trim();
  return { found: true, path: bin, version: line, bundled: bin === bundledScrcpy() };
});

ipcMain.handle('scrcpy:setPath', async (_e, p) => {
  if (!p || !fs.existsSync(p)) return { ok: false, error: 'Path does not exist' };
  const cfg = readConfig();
  cfg.scrcpyPath = p;
  writeConfig(cfg);
  cachedScrcpy = p;
  const v = await run(p, ['--version'], 5000);
  return { ok: v.ok, version: (v.stdout.split(/\r?\n/)[0] || '').trim(), error: v.ok ? null : 'Not a valid scrcpy binary' };
});

ipcMain.handle('scrcpy:useBundled', async () => {
  const b = bundledScrcpy();
  if (!b) return { ok: false, error: 'Bundled scrcpy is missing' };
  const cfg = readConfig();
  delete cfg.scrcpyPath;
  writeConfig(cfg);
  cachedScrcpy = b;
  const v = await run(b, ['--version'], 5000);
  return { ok: v.ok, path: b, version: (v.stdout.split(/\r?\n/)[0] || '').trim() };
});

ipcMain.handle('scrcpy:browse', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select scrcpy executable',
    properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'scrcpy', extensions: ['exe'] }] : [{ name: 'All', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  return { canceled: false, path: res.filePaths[0] };
});

ipcMain.handle('mirror:running', (_e, serial) => ({ running: mirrors.has(serial) }));

ipcMain.handle('mirror:start', async (_e, serial, opts) => {
  if (!serial) return { ok: false, error: 'No device selected' };
  if (mirrors.has(serial)) return { ok: true, already: true };
  const bin = await resolveScrcpy();
  if (!bin) return { ok: false, error: 'scrcpy not found' };

  // Make scrcpy share our adb (one adb server → no version-mismatch restarts)
  const adbBin = cachedAdb || (await resolveAdb());
  const env = { ...process.env };
  if (adbBin && adbBin !== 'adb' && adbBin !== 'adb.exe') env.ADB = adbBin;

  const args = buildScrcpyArgs(serial, opts || {});
  let child;
  try {
    child = spawn(bin, args, { env, cwd: path.dirname(bin), windowsHide: false });
  } catch (e) {
    return { ok: false, error: e.message };
  }
  mirrors.set(serial, child);
  let stderr = '';
  if (child.stderr) child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 8000) stderr = stderr.slice(-8000); });
  child.on('error', (err) => {
    mirrors.delete(serial);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mirror:closed', { serial, code: -1, error: err.message });
  });
  child.on('exit', (code) => {
    mirrors.delete(serial);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mirror:closed', { serial, code, error: code ? stderr.trim() : '' });
    }
  });

  // Catch an immediate failure (e.g. device gone) before reporting success
  const early = await new Promise((resolve) => {
    let settled = false;
    const t = setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, 1200);
    child.once('exit', (code) => { if (!settled) { settled = true; clearTimeout(t); resolve({ code, stderr }); } });
  });
  if (early && early.code) {
    return { ok: false, error: (early.stderr || '').split(/\r?\n/).filter(Boolean).pop() || 'scrcpy exited unexpectedly' };
  }
  return { ok: true };
});

ipcMain.handle('mirror:stop', (_e, serial) => {
  const child = mirrors.get(serial);
  if (!child) return { ok: true };
  try { child.kill(); } catch { /* ignore */ }
  return { ok: true };
});

ipcMain.handle('device:key', async (_e, serial, keycode) => {
  const r = await adb(deviceArgs(serial, ['shell', 'input', 'keyevent', String(keycode)]));
  return { ok: r.ok, error: r.ok ? null : (r.stderr || r.error) };
});

ipcMain.handle('device:screenshot', async (_e, serial) => {
  const bin = cachedAdb || (await resolveAdb());
  if (!bin) return { ok: false, error: 'ADB not found' };
  const buf = await new Promise((resolve) => {
    execFile(bin, deviceArgs(serial, ['exec-out', 'screencap', '-p']),
      { maxBuffer: 128 * 1024 * 1024, encoding: 'buffer', windowsHide: true, timeout: 20000 },
      (err, stdout) => resolve(err ? null : stdout));
  });
  if (!buf || !buf.length) return { ok: false, error: 'Capture failed' };
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save screenshot',
    defaultPath: `droiddeck-${Date.now()}.png`,
    filters: [{ name: 'PNG image', extensions: ['png'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try { fs.writeFileSync(res.filePath, buf); } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, path: res.filePath };
});

ipcMain.handle('shell:openExternal', async (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) await shell.openExternal(url);
  return { ok: true };
});

function killAllMirrors() {
  for (const child of mirrors.values()) { try { child.kill(); } catch { /* ignore */ } }
  mirrors.clear();
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#0f1115',
    title: 'DroidDeck',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => (mainWindow = null));
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', killAllMirrors);

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
