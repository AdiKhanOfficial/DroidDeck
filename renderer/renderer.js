'use strict';

const $ = (id) => document.getElementById(id);

const state = {
  adbFound: false, adbPath: '', adbVersion: '',
  devices: [], serial: null, picked: false,
  info: null, users: [], current: null, deviceLoaded: false,
  apps: [], appsLoaded: false, appFilter: 'all', appSearch: '',
  services: [], servicesLoaded: false, svcFilter: 'all', svcSearch: '',
  view: 'device', busy: false,
  scrcpy: { found: false, path: '', version: '', bundled: false, checked: false },
  mirrorOn: false,
  mirrorOpts: { alwaysOnTop: true, screenOff: false, stayAwake: true, fullscreen: false, noAudio: false, quality: 'balanced' }
};

const QUALITY = {
  smooth:   { maxSize: 1024, bitrate: '4M',  label: 'Smooth',   desc: 'Lower resolution, lightest on CPU & USB' },
  balanced: { maxSize: 1600, bitrate: '8M',  label: 'Balanced', desc: 'Good detail with low lag (recommended)' },
  crisp:    { maxSize: 0,    bitrate: '16M', label: 'Crisp',    desc: 'Native resolution, highest quality' }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(title, body, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = '<div class="toast-title"></div><div class="toast-body"></div>';
  el.querySelector('.toast-title').textContent = title;
  el.querySelector('.toast-body').textContent = body || '';
  $('toasts').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(16px)';
    setTimeout(() => el.remove(), 300);
  }, 3800);
}
let busyCount = 0;
function progress(on) {
  busyCount += on ? 1 : -1;
  if (busyCount < 0) busyCount = 0;
  $('topProgress').classList.toggle('hidden', busyCount === 0);
}
function lockUI(on) { state.busy = on; document.body.classList.toggle('ui-busy', on); }
function btnLoading(btn, text) {
  if (!btn) return () => {};
  const html = btn.innerHTML; const wasDisabled = btn.disabled;
  btn.classList.add('loading'); btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span>${text}`;
  return () => { btn.classList.remove('loading'); btn.innerHTML = html; btn.disabled = wasDisabled; };
}
function shortName(pkg) {
  const seg = String(pkg).split('.').filter(Boolean);
  const s = seg[seg.length - 1] || pkg;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function onlineDevices() { return state.devices.filter((d) => d.state === 'device'); }

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
function updateNav() {
  const connected = state.picked && !!state.serial;
  document.querySelectorAll('.nav-item').forEach((b) => {
    const v = b.dataset.view;
    const locked = (v === 'users' || v === 'apps' || v === 'services' || v === 'mirror') && !connected;
    b.disabled = locked;
    b.classList.toggle('active', v === state.view);
  });
}
async function setView(v) {
  const connected = state.picked && !!state.serial;
  if ((v === 'users' || v === 'apps' || v === 'services' || v === 'mirror') && !connected) return;
  state.view = v;
  updateNav();
  renderView();
  if (v === 'apps' && connected && !state.appsLoaded) await loadApps();
  if (v === 'services' && connected && !state.servicesLoaded) await loadServices();
  if (v === 'mirror' && connected) await loadMirror();
}

// ---------------------------------------------------------------------------
// Side status
// ---------------------------------------------------------------------------
function setSideStatus(kind, text) {
  const el = $('sideStatus');
  el.className = 'side-status' + (kind === 'ok' ? ' ok' : kind === 'bad' ? ' bad' : '');
  $('sideStatusText').textContent = text;
}
function renderDeviceSelect() {
  const sel = $('deviceSelect');
  const online = onlineDevices();
  if (!state.picked || online.length < 1) { sel.classList.add('hidden'); return; }
  sel.classList.remove('hidden');
  sel.innerHTML = '';
  online.forEach((d) => {
    const o = document.createElement('option');
    o.value = d.serial;
    o.textContent = (d.model || d.serial).replace(/_/g, ' ');
    sel.appendChild(o);
  });
  sel.value = state.serial;
}

// ---------------------------------------------------------------------------
// Master render
// ---------------------------------------------------------------------------
function renderView() {
  const titles = {
    device: ['Device', 'Overview & connection'],
    mirror: ['Mirror', 'View and control your phone on this PC'],
    users: ['Users', 'Manage multi-user profiles'],
    apps: ['Apps', 'Disable or uninstall installed apps'],
    services: ['Services', 'Background services running, grouped by app'],
    settings: ['Settings', 'App configuration']
  };
  $('viewTitle').textContent = titles[state.view][0];
  $('viewSub').textContent = titles[state.view][1];
  const view = $('view');

  if (state.view === 'settings') { renderSettings(view); return; }

  if (!state.adbFound) { setSideStatus('bad', 'ADB not found'); renderAdbMissing(view); return; }

  const online = onlineDevices();
  if (!online.length) {
    state.picked = false;
    const unauth = state.devices.find((d) => d.state === 'unauthorized');
    setSideStatus('bad', unauth ? 'Unauthorized' : 'No device');
    updateNav(); renderDeviceSelect();
    renderConnect(view, !!unauth);
    return;
  }
  if (online.length > 1 && !state.picked) {
    setSideStatus('ok', online.length + ' devices');
    updateNav(); renderDeviceSelect();
    renderPicker(view);
    return;
  }
  if (!state.serial || !online.find((d) => d.serial === state.serial)) state.serial = online[0].serial;
  state.picked = true;

  const dev = state.devices.find((d) => d.serial === state.serial) || {};
  const label = ((state.info && (state.info.marketName || state.info.model)) || dev.model || state.serial).replace(/_/g, ' ');
  setSideStatus('ok', label);
  updateNav(); renderDeviceSelect();

  if (state.view === 'device') renderDeviceView(view);
  else if (state.view === 'mirror') renderMirrorView(view);
  else if (state.view === 'users') renderUsersView(view);
  else if (state.view === 'apps') renderAppsView(view);
  else if (state.view === 'services') renderServicesView(view);
}

// ---------------------------------------------------------------------------
// Views: ADB missing / Connect / Picker
// ---------------------------------------------------------------------------
function renderAdbMissing(view) {
  view.innerHTML = `
    <div class="connect"><div class="connect-card">
      <div class="connect-icon">${iconPlug()}</div>
      <h3>ADB not found</h3>
      <p class="lead">Could not locate the <b>adb</b> tool. Install Android platform-tools, or set its path in Settings.</p>
      <button class="btn btn-primary" onclick="void 0" id="goSettings">Open Settings</button>
    </div></div>`;
  $('goSettings').onclick = () => setView('settings');
}

function renderConnect(view, unauthorized) {
  view.innerHTML = `
    <div class="connect"><div class="connect-card">
      <div class="connect-icon">${iconPhone()}</div>
      <h3>${unauthorized ? 'Allow USB debugging on your phone' : 'Connect your Android phone'}</h3>
      <p class="lead">${unauthorized
        ? 'Your phone is connected but has not authorised this computer yet.'
        : 'Plug your Android phone into this computer with a USB cable to get started.'}</p>
      <div class="steps">
        <div class="step"><div class="step-num">1</div><div class="step-text">Connect the phone with a <b>USB cable</b>.</div></div>
        <div class="step"><div class="step-num">2</div><div class="step-text">Enable <b>USB debugging</b> <span>(Settings → Developer options. No Developer options? Tap Build number 7 times in About phone.)</span></div></div>
        <div class="step"><div class="step-num">3</div><div class="step-text">On the phone, tap <b>Allow</b> on the "Allow USB debugging?" dialog <span>(tick "Always allow").</span></div></div>
      </div>
      <button class="btn btn-primary" id="connectRefresh">${iconRefresh()} Refresh</button>
    </div></div>`;
  $('connectRefresh').onclick = refresh;
}

function renderPicker(view) {
  const online = onlineDevices();
  view.innerHTML = `
    <div class="picker">
      <div class="section-head"><h3>Select a device</h3></div>
      <p class="apps-count">${online.length} devices connected. Choose one to manage.</p>
      <div class="picker-grid" id="pickerGrid"></div>
    </div>`;
  const grid = $('pickerGrid');
  online.forEach((d) => {
    const b = document.createElement('button');
    b.className = 'picker-card';
    b.innerHTML = `
      <div class="pc-icon">${iconPhone(22)}</div>
      <div><div class="pc-name">${escapeHtml((d.model || d.serial).replace(/_/g, ' '))}</div>
      <div class="pc-serial">${escapeHtml(d.serial)}</div></div>
      <div class="pc-go">${iconChevron()}</div>`;
    b.onclick = () => selectDevice(d.serial);
    grid.appendChild(b);
  });
}

// ---------------------------------------------------------------------------
// View: Device overview
// ---------------------------------------------------------------------------
function renderDeviceView(view) {
  const i = state.info;
  if (!i) { view.innerHTML = skeletons(3); loadDevice(); return; }
  const name = i.marketName && i.marketName !== '' ? i.marketName : (i.model || '—');
  const maker = i.manufacturer || i.brand || '';
  const used = state.users.filter((u) => userType(u) !== 'clone').length;
  const stat = (label, value, mono) => `<div class="stat"><span class="stat-label">${label}</span><span class="stat-value${mono ? ' mono' : ''}">${escapeHtml(value || '—')}</span></div>`;
  view.innerHTML = `
    <div class="hero">
      <div class="hero-icon">${iconPhone(28)}</div>
      <div class="hero-main">
        <div class="hero-name">${escapeHtml(name)} <span class="hero-pill">Connected</span></div>
        <div class="hero-sub">${escapeHtml([maker, i.android ? 'Android ' + i.android : '', i.model].filter(Boolean).join(' · '))}</div>
      </div>
    </div>
    <div class="stats">
      ${stat('Android', i.android ? i.android + ' · SDK ' + (i.sdk || '?') : '—')}
      ${stat('Security patch', i.securityPatch)}
      ${stat('Manufacturer', maker)}
      ${stat('CPU', i.abi)}
      ${stat('Build', i.buildId)}
      ${stat('Serial', state.serial, true)}
    </div>
    <div class="section-head"><h3>User switching</h3></div>
    <div class="switcher-row">
      <div class="switcher-text"><strong>Quick Settings user switcher</strong><span>Switch users directly from the phone's notification shade.</span></div>
      <label class="switch"><input type="checkbox" id="switcherToggle" ${i.switcher ? 'checked' : ''}/><span class="slider"></span></label>
    </div>
    <div class="section-head"><h3>Quick actions</h3></div>
    <div class="qa-grid qa-3">
      <button class="qa-tile qa-feature" id="qaMirror">
        <div class="qa-ic">${iconCast(20)}</div>
        <div class="qa-txt"><div class="qa-title">Mirror screen</div><div class="qa-desc">See & control this phone on your PC</div></div>
        <div class="qa-go">${iconChevron()}</div>
      </button>
      <button class="qa-tile" id="qaUsers">
        <div class="qa-ic">${iconUsers()}</div>
        <div class="qa-txt"><div class="qa-title">Users</div><div class="qa-desc">${used}${i.maxUsers ? ' of ' + i.maxUsers : ''} profiles</div></div>
        <div class="qa-go">${iconChevron()}</div>
      </button>
      <button class="qa-tile" id="qaApps">
        <div class="qa-ic">${iconApps()}</div>
        <div class="qa-txt"><div class="qa-title">Apps</div><div class="qa-desc">Disable or uninstall apps</div></div>
        <div class="qa-go">${iconChevron()}</div>
      </button>
    </div>`;
  $('switcherToggle').onchange = (e) => toggleSwitcher(e.target.checked);
  $('qaMirror').onclick = () => setView('mirror');
  $('qaUsers').onclick = () => setView('users');
  $('qaApps').onclick = () => setView('apps');
}

// ---------------------------------------------------------------------------
// View: Mirror (scrcpy)
// ---------------------------------------------------------------------------
const KEY = { HOME: 3, BACK: 4, RECENTS: 187, POWER: 26, VOLUP: 24, VOLDOWN: 25, MUTE: 164, NOTIF: 83 };

async function loadMirror() {
  if (!state.scrcpy.checked) {
    const s = await window.api.scrcpyStatus();
    state.scrcpy = { found: s.found, path: s.path || '', version: s.version || '', bundled: !!s.bundled, checked: true };
  }
  if (state.serial) {
    const r = await window.api.mirrorRunning(state.serial);
    state.mirrorOn = !!(r && r.running);
  }
  if (state.view === 'mirror') renderMirrorView($('view'));
}

function renderMirrorView(view) {
  if (!state.scrcpy.checked) { view.innerHTML = skeletons(2); loadMirror(); return; }

  if (!state.scrcpy.found) {
    view.innerHTML = `
      <div class="connect"><div class="connect-card">
        <div class="connect-icon">${iconCast(26)}</div>
        <h3>Mirror engine not found</h3>
        <p class="lead">DroidDeck mirrors your phone with <b>scrcpy</b>. It normally ships inside the app — if you moved things around, point DroidDeck to a <b>scrcpy</b> executable in Settings, or grab it below.</p>
        <div class="modal-actions" style="justify-content:center;gap:10px">
          <button class="btn btn-ghost" id="mGet">${iconDownload()} Get scrcpy</button>
          <button class="btn btn-primary" id="mSettings">Open Settings</button>
        </div>
      </div></div>`;
    $('mSettings').onclick = () => setView('settings');
    $('mGet').onclick = () => window.api.openExternal('https://github.com/Genymobile/scrcpy/releases/latest');
    return;
  }

  const dev = state.devices.find((d) => d.serial === state.serial) || {};
  const name = ((state.info && (state.info.marketName || state.info.model)) || dev.model || state.serial).replace(/_/g, ' ');
  const on = state.mirrorOn;
  const o = state.mirrorOpts;
  const optRow = (key, title, desc) => `
    <label class="opt-row">
      <div class="opt-text"><strong>${title}</strong><span>${desc}</span></div>
      <span class="switch"><input type="checkbox" data-opt="${key}" ${o[key] ? 'checked' : ''}/><span class="slider"></span></span>
    </label>`;

  view.innerHTML = `
    <div class="mirror-grid">
      <div class="mirror-stage ${on ? 'live' : ''}">
        <div class="phone-frame">
          <div class="phone-glow"></div>
          <div class="phone-screen">
            <div class="phone-ic">${on ? iconCastOn(40) : iconCast(40)}</div>
            <div class="phone-state">${on ? 'Mirroring in a separate window' : 'Ready to mirror'}</div>
            <div class="phone-note">${on ? 'The live view opens as its own window — drag it anywhere, pin it on top.' : escapeHtml(name)}</div>
          </div>
        </div>
        <button class="btn ${on ? 'btn-danger' : 'btn-primary'} btn-lg mirror-btn" id="mirrorToggle">
          ${on ? iconStop() + ' Stop mirroring' : iconCast(16) + ' Start mirroring'}
        </button>
        <div class="mirror-hint">${state.scrcpy.bundled ? 'Bundled engine' : 'Custom engine'} · scrcpy ${escapeHtml((state.scrcpy.version || '').replace(/^scrcpy\s*/i, '').split(' ')[0] || '')}</div>
      </div>

      <div class="mirror-side">
        <div class="panel-card">
          <div class="pc-head"><h3>Options</h3></div>
          ${optRow('alwaysOnTop', 'Always on top', 'Keep the phone window pinned above everything')}
          ${optRow('screenOff', 'Turn phone screen off', 'Blank the phone while you control it from here')}
          ${optRow('stayAwake', 'Keep phone awake', 'Stop the phone from sleeping while mirroring')}
          ${optRow('fullscreen', 'Start fullscreen', 'Open the mirror window maximised')}
          ${optRow('noAudio', 'Mute audio', "Don't forward the phone's audio to this PC")}
          <div class="pc-head" style="margin-top:6px"><h3>Quality</h3></div>
          <div class="seg" id="qualitySeg">
            ${Object.entries(QUALITY).map(([k, q]) => `<button class="seg-btn ${o.quality === k ? 'active' : ''}" data-q="${k}" title="${q.desc}">${q.label}</button>`).join('')}
          </div>
          <div class="seg-desc">${QUALITY[o.quality].desc}</div>
        </div>

        <div class="panel-card">
          <div class="pc-head"><h3>Quick controls</h3><span class="pc-sub">Works with or without the mirror open</span></div>
          <div class="ctrl-grid" id="ctrlGrid">
            <button class="ctrl-btn" data-key="BACK" title="Back">${iconBack()}<span>Back</span></button>
            <button class="ctrl-btn" data-key="HOME" title="Home">${iconHome()}<span>Home</span></button>
            <button class="ctrl-btn" data-key="RECENTS" title="Recent apps">${iconRecents()}<span>Recents</span></button>
            <button class="ctrl-btn" data-key="VOLUP" title="Volume up">${iconVol(true)}<span>Vol +</span></button>
            <button class="ctrl-btn" data-key="VOLDOWN" title="Volume down">${iconVol(false)}<span>Vol −</span></button>
            <button class="ctrl-btn" data-key="POWER" title="Power / lock">${iconPower()}<span>Power</span></button>
          </div>
          <button class="btn btn-ghost" id="shotBtn" style="width:100%;justify-content:center;margin-top:12px">${iconShot()} Save screenshot to PC</button>
        </div>
      </div>
    </div>`;

  $('mirrorToggle').onclick = () => (state.mirrorOn ? stopMirror() : startMirror($('mirrorToggle')));
  view.querySelectorAll('input[data-opt]').forEach((el) => {
    el.onchange = () => { state.mirrorOpts[el.dataset.opt] = el.checked; };
  });
  $('qualitySeg').onclick = (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    state.mirrorOpts.quality = b.dataset.q;
    renderMirrorView(view);
  };
  $('ctrlGrid').onclick = (e) => {
    const b = e.target.closest('.ctrl-btn'); if (!b) return;
    sendKey(b.dataset.key, b);
  };
  $('shotBtn').onclick = () => takeScreenshot($('shotBtn'));
}

function mirrorArgsFromOpts() {
  const o = state.mirrorOpts;
  const q = QUALITY[o.quality] || QUALITY.balanced;
  const dev = state.devices.find((d) => d.serial === state.serial) || {};
  const name = ((state.info && (state.info.marketName || state.info.model)) || dev.model || state.serial).replace(/_/g, ' ');
  return {
    alwaysOnTop: o.alwaysOnTop, screenOff: o.screenOff, stayAwake: o.stayAwake,
    fullscreen: o.fullscreen, noAudio: o.noAudio,
    maxSize: q.maxSize, bitrate: q.bitrate,
    title: 'DroidDeck — ' + name
  };
}
async function startMirror(btn) {
  progress(true);
  const done = btnLoading(btn, 'Starting…');
  const r = await window.api.startMirror(state.serial, mirrorArgsFromOpts());
  done(); progress(false);
  if (r.ok) {
    state.mirrorOn = true;
    toast('Mirror started', 'Your phone is now showing in a separate window.', 'ok');
    if (state.view === 'mirror') renderMirrorView($('view'));
  } else {
    toast('Could not start mirror', r.error || '', 'err');
  }
}
async function stopMirror() {
  progress(true);
  await window.api.stopMirror(state.serial);
  progress(false);
  state.mirrorOn = false;
  if (state.view === 'mirror') renderMirrorView($('view'));
}
async function sendKey(name, btn) {
  const code = KEY[name]; if (code == null) return;
  btn && btn.classList.add('pulse');
  const r = await window.api.deviceKey(state.serial, code);
  setTimeout(() => btn && btn.classList.remove('pulse'), 160);
  if (!r.ok) toast('Control failed', r.error || '', 'err');
}
async function takeScreenshot(btn) {
  progress(true);
  const done = btnLoading(btn, 'Capturing…');
  const r = await window.api.deviceScreenshot(state.serial);
  done(); progress(false);
  if (r.ok) toast('Screenshot saved', r.path, 'ok');
  else if (!r.canceled) toast('Screenshot failed', r.error || '', 'err');
}

// ---------------------------------------------------------------------------
// View: Users
// ---------------------------------------------------------------------------
function userType(u) {
  if (u.id === 0) return 'owner';
  if (/multiapp|clone/i.test(u.name) || (u.flags & 0x20)) return 'clone';
  if (u.flags & 0x04) return 'guest';
  return 'secondary';
}
function renderUsersView(view) {
  if (!state.deviceLoaded) { view.innerHTML = skeletons(3); loadDevice(); return; }
  const canAdd = state.info && state.info.maxUsers
    ? state.users.filter((u) => userType(u) !== 'clone').length < state.info.maxUsers : true;
  view.innerHTML = `
    <div class="section-head"><h3>Users on this device</h3>
      <button class="btn btn-primary btn-sm" id="addUserBtn" ${canAdd ? '' : 'disabled'}>${iconPlus()} Add user</button>
    </div>
    <div class="user-list" id="userList"></div>`;
  $('addUserBtn').onclick = () => { $('newUserName').value = ''; openModal('createModal'); setTimeout(() => $('newUserName').focus(), 40); };
  const list = $('userList');
  state.users.forEach((u) => {
    const type = userType(u);
    const isCurrent = state.current === u.id;
    const card = document.createElement('div');
    card.className = 'user-card' + (isCurrent ? ' current' : '');
    const initial = (u.name || '?').trim().charAt(0).toUpperCase() || '#';
    let badges = '';
    if (type === 'owner') badges += '<span class="badge badge-owner">Owner</span>';
    if (type === 'clone') badges += '<span class="badge badge-clone">App clone</span>';
    if (u.managedBy) badges += `<span class="badge badge-managed">${escapeHtml(u.managedBy)}</span>`;
    if (isCurrent) badges += '<span class="badge badge-current">Active</span>';
    const typeLabel = { owner: 'Primary user', secondary: 'Secondary user', clone: 'App-clone profile', guest: 'Guest' }[type] || 'User';
    card.innerHTML = `
      <div class="avatar ${isCurrent ? 'accent' : ''}">${escapeHtml(initial)}</div>
      <div class="user-info">
        <div class="user-name">${escapeHtml(u.name || 'User ' + u.id)} ${badges}</div>
        <div class="user-meta">User ID ${u.id} · ${typeLabel}${u.running ? ' · running' : ''}</div>
      </div>
      <div class="user-actions"></div>`;
    const actions = card.querySelector('.user-actions');
    if (type !== 'clone') {
      const sw = document.createElement('button');
      sw.className = 'btn btn-outline btn-sm';
      sw.textContent = isCurrent ? 'Active' : 'Switch';
      sw.disabled = isCurrent || state.busy;
      sw.onclick = () => doSwitch(u.id, sw);
      actions.appendChild(sw);
    }
    if (type !== 'owner' && type !== 'clone') {
      const rm = document.createElement('button');
      rm.className = 'btn btn-outline danger btn-sm';
      rm.textContent = 'Remove';
      rm.disabled = state.busy;
      rm.onclick = () => askRemove(u);
      actions.appendChild(rm);
    }
    list.appendChild(card);
  });
}

// ---------------------------------------------------------------------------
// View: Apps
// ---------------------------------------------------------------------------
function filteredApps() {
  let list = state.apps;
  const f = state.appFilter;
  if (f === 'system') list = list.filter((a) => a.system && !a.removed);
  else if (f === 'user') list = list.filter((a) => !a.system && !a.removed);
  else if (f === 'disabled') list = list.filter((a) => !a.enabled && !a.removed);
  else if (f === 'removed') list = list.filter((a) => a.removed);
  else list = list.filter((a) => !a.removed);
  const q = state.appSearch.trim().toLowerCase();
  if (q) list = list.filter((a) => a.package.toLowerCase().includes(q) || window.friendlyAppName(a.package).toLowerCase().includes(q));
  return list;
}
function renderAppsView(view) {
  if (!state.appsLoaded) { view.innerHTML = `<div class="apps-count">Loading apps…</div>${skeletons(6)}`; return; }
  const tabs = [['all', 'All'], ['user', 'User'], ['system', 'System'], ['disabled', 'Disabled'], ['removed', 'Removed']];
  view.innerHTML = `
    <div class="apps-toolbar">
      <div class="search">${iconSearch()}<input type="text" id="appSearch" placeholder="Search package name…" /></div>
      <div class="filter-tabs" id="filterTabs">
        ${tabs.map(([k, l]) => `<button class="filter-tab ${state.appFilter === k ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}
      </div>
    </div>
    <div class="apps-count" id="appsCount"></div>
    <div class="app-list" id="appList"></div>`;
  const search = $('appSearch');
  search.value = state.appSearch;
  search.oninput = () => { state.appSearch = search.value; updateAppList(); };
  $('filterTabs').onclick = (e) => {
    const t = e.target.closest('.filter-tab'); if (!t) return;
    state.appFilter = t.dataset.f;
    document.querySelectorAll('.filter-tab').forEach((x) => x.classList.toggle('active', x === t));
    updateAppList();
  };
  const list = $('appList');
  list.onclick = (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const app = state.apps.find((a) => a.package === btn.dataset.pkg); if (!app) return;
    const act = btn.dataset.act;
    if (act === 'enable') appSetEnabled(app, true, btn);
    else if (act === 'disable') appSetEnabled(app, false, btn);
    else if (act === 'uninstall') appUninstall(app);
    else if (act === 'reinstall') appReinstall(app, btn);
  };
  updateAppList();
}
function updateAppList() {
  const list = $('appList'); const count = $('appsCount');
  if (!list) return;
  const apps = filteredApps();
  count.textContent = apps.length + ' app' + (apps.length === 1 ? '' : 's');
  if (!apps.length) { list.innerHTML = '<div class="empty-note">No apps match.</div>'; return; }
  list.innerHTML = apps.slice(0, 600).map((a) => {
    const nm = window.friendlyAppName(a.package);
    let tags = a.system ? '<span class="badge badge-sys">System</span>' : '<span class="badge badge-user">User</span>';
    if (a.removed) tags += '<span class="badge badge-removed">Removed</span>';
    else if (!a.enabled) tags += '<span class="badge badge-off">Disabled</span>';
    if (a.critical) tags += '<span class="badge badge-sys">Protected</span>';
    let actions = '';
    if (a.removed) {
      actions = `<button class="btn btn-outline btn-sm" data-act="reinstall" data-pkg="${escapeHtml(a.package)}">Reinstall</button>`;
    } else if (a.critical) {
      actions = `<button class="btn btn-outline btn-sm" disabled title="Protected system component">Protected</button>`;
    } else {
      actions = a.enabled
        ? `<button class="btn btn-outline danger btn-sm" data-act="disable" data-pkg="${escapeHtml(a.package)}">Disable</button>`
        : `<button class="btn btn-outline btn-sm" data-act="enable" data-pkg="${escapeHtml(a.package)}">Enable</button>`;
      actions += `<button class="btn btn-outline danger btn-sm" data-act="uninstall" data-pkg="${escapeHtml(a.package)}">Uninstall</button>`;
    }
    return `<div class="app-row ${a.enabled || a.removed ? '' : 'is-off'}">
      <div class="app-icon">${escapeHtml(nm.charAt(0).toUpperCase())}</div>
      <div class="app-main">
        <div class="app-name">${escapeHtml(nm)}</div>
        <div class="app-pkg" title="${escapeHtml(a.package)}">${escapeHtml(a.package)}</div>
        <div class="app-tags">${tags}</div>
      </div>
      <div class="app-actions">${actions}</div></div>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// View: Services
// ---------------------------------------------------------------------------
function filteredServices() {
  let list = state.services;
  const f = state.svcFilter;
  if (f === 'system') list = list.filter((s) => s.system);
  else if (f === 'user') list = list.filter((s) => !s.system);
  const q = state.svcSearch.trim().toLowerCase();
  if (q) list = list.filter((s) => s.package.toLowerCase().includes(q) || window.friendlyAppName(s.package).toLowerCase().includes(q));
  return list;
}
function renderServicesView(view) {
  if (!state.servicesLoaded) { view.innerHTML = `<div class="apps-count">Reading running services…</div>${skeletons(6)}`; return; }
  const tabs = [['all', 'All'], ['user', 'User'], ['system', 'System']];
  view.innerHTML = `
    <div class="info-bar">${iconInfo()}<div>These apps are running background services right now. <b>Force stop</b> frees memory immediately; <b>Disable</b> stops an app (and its services) from running at all. Items marked "Protected" are core components left alone to keep the phone stable.</div></div>
    <div class="apps-toolbar">
      <div class="search">${iconSearch()}<input type="text" id="svcSearch" placeholder="Search app or package…" /></div>
      <div class="filter-tabs" id="svcTabs">${tabs.map(([k, l]) => `<button class="filter-tab ${state.svcFilter === k ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="apps-count" id="svcCount"></div>
    <div class="app-list" id="svcList"></div>`;
  const search = $('svcSearch');
  search.value = state.svcSearch;
  search.oninput = () => { state.svcSearch = search.value; updateServiceList(); };
  $('svcTabs').onclick = (e) => {
    const t = e.target.closest('.filter-tab'); if (!t) return;
    state.svcFilter = t.dataset.f;
    document.querySelectorAll('#svcTabs .filter-tab').forEach((x) => x.classList.toggle('active', x === t));
    updateServiceList();
  };
  const list = $('svcList');
  list.onclick = (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const s = state.services.find((x) => x.package === btn.dataset.pkg); if (!s) return;
    const act = btn.dataset.act;
    if (act === 'stop') svcForceStop(s, btn);
    else if (act === 'disable') svcSetEnabled(s, false, btn);
    else if (act === 'enable') svcSetEnabled(s, true, btn);
  };
  updateServiceList();
}
function updateServiceList() {
  const list = $('svcList'); const count = $('svcCount'); if (!list) return;
  const items = filteredServices();
  const total = items.reduce((n, s) => n + s.count, 0);
  count.textContent = items.length + ' app' + (items.length === 1 ? '' : 's') + ' · ' + total + ' service' + (total === 1 ? '' : 's') + ' running';
  if (!items.length) { list.innerHTML = '<div class="empty-note">No running services match.</div>'; return; }
  list.innerHTML = items.map((s) => {
    const nm = window.friendlyAppName(s.package);
    const names = s.services.map((x) => x.replace(/^\./, '')).join(', ');
    let tags = s.system ? '<span class="badge badge-sys">System</span>' : '<span class="badge badge-user">User</span>';
    if (!s.enabled) tags += '<span class="badge badge-off">Disabled</span>';
    if (s.critical) tags += '<span class="badge badge-sys">Protected</span>';
    let actions;
    if (s.critical) {
      actions = `<button class="btn btn-outline btn-sm" disabled title="Protected system component">Protected</button>`;
    } else {
      actions = `<button class="btn btn-outline btn-sm" data-act="stop" data-pkg="${escapeHtml(s.package)}">Force stop</button>`;
      actions += s.enabled
        ? `<button class="btn btn-outline danger btn-sm" data-act="disable" data-pkg="${escapeHtml(s.package)}">Disable</button>`
        : `<button class="btn btn-outline btn-sm" data-act="enable" data-pkg="${escapeHtml(s.package)}">Enable</button>`;
    }
    return `<div class="app-row col ${s.enabled ? '' : 'is-off'}">
      <div class="app-icon">${escapeHtml(nm.charAt(0).toUpperCase())}</div>
      <div class="app-main">
        <div class="app-name">${escapeHtml(nm)} <span class="count-chip">${s.count} service${s.count === 1 ? '' : 's'}</span></div>
        <div class="app-pkg">${escapeHtml(s.package)}</div>
        <div class="svc-names" title="${escapeHtml(names)}">${escapeHtml(names)}</div>
        <div class="app-tags">${tags}</div>
      </div>
      <div class="app-actions">${actions}</div></div>`;
  }).join('');
}
async function svcForceStop(s, btn) {
  lockUI(true); progress(true);
  const done = btnLoading(btn, 'Stopping…');
  const r = await window.api.forceStopApp(state.serial, s.package);
  done(); lockUI(false); progress(false);
  if (r.ok) { toast('Force-stopped', window.friendlyAppName(s.package), 'ok'); await loadServices(); }
  else toast('Failed', r.error || '', 'err');
}
async function svcSetEnabled(s, enable, btn) {
  if (!enable) {
    confirmDialog({
      title: 'Disable ' + window.friendlyAppName(s.package) + '?',
      msg: 'Stops this app and all its services from running. You can re-enable it any time.',
      warn: s.system ? 'This is a system app — only disable apps you recognise as bloatware.' : null,
      okLabel: 'Disable',
      onOk: async () => {
        const done = btnLoading($('confirmOk'), 'Disabling…'); progress(true);
        const r = await window.api.setAppEnabled(state.serial, s.package, false);
        progress(false); done(); closeModals();
        if (r.ok) { toast('App disabled', s.package, 'ok'); await loadServices(); }
        else toast('Failed', r.error || '', 'err');
      }
    });
  } else {
    lockUI(true); progress(true);
    const done = btnLoading(btn, 'Enabling…');
    const r = await window.api.setAppEnabled(state.serial, s.package, true);
    done(); lockUI(false); progress(false);
    if (r.ok) { toast('App enabled', s.package, 'ok'); await loadServices(); }
    else toast('Failed', r.error || '', 'err');
  }
}

// ---------------------------------------------------------------------------
// View: Settings
// ---------------------------------------------------------------------------
function renderSettings(view) {
  const sc = state.scrcpy;
  const scStatus = !sc.checked ? 'Checking…'
    : sc.found ? (sc.bundled ? 'Using bundled engine · ' : 'Using custom path · ') + escapeHtml(sc.version || '')
    : 'scrcpy not found';
  view.innerHTML = `
    <div class="settings-card">
      <div class="pc-head"><h3>ADB</h3></div>
      <label class="field-label" style="margin-top:4px">ADB executable path</label>
      <div class="path-row">
        <input type="text" id="adbPathInput" class="input" placeholder="Path to adb" value="${escapeHtml(state.adbPath || '')}" />
        <button id="browseAdb" class="btn btn-ghost">Browse</button>
      </div>
      <p class="hint">${escapeHtml(state.adbVersion || 'ADB not detected')}</p>
      <div class="modal-actions" style="margin-top:14px"><button id="saveAdbPath" class="btn btn-primary">Save path</button></div>
    </div>

    <div class="settings-card" style="margin-top:14px">
      <div class="pc-head"><h3>Screen mirror engine</h3></div>
      <p class="modal-sub" style="margin:2px 0 12px">DroidDeck uses <b>scrcpy</b> for live mirroring and control. A copy is bundled with the app; set a custom path only if you prefer your own.</p>
      <label class="field-label" style="margin-top:0">scrcpy executable path</label>
      <div class="path-row">
        <input type="text" id="scrcpyPathInput" class="input" placeholder="Path to scrcpy" value="${escapeHtml(sc.found && !sc.bundled ? sc.path : '')}" />
        <button id="browseScrcpy" class="btn btn-ghost">Browse</button>
      </div>
      <p class="hint ${sc.found ? 'ok-hint' : ''}">${scStatus}</p>
      <div class="modal-actions" style="margin-top:14px;gap:10px">
        <button id="useBundledScrcpy" class="btn btn-ghost">Use bundled</button>
        <button id="saveScrcpyPath" class="btn btn-primary">Save path</button>
      </div>
    </div>`;
  $('browseAdb').onclick = async () => {
    const r = await window.api.adbBrowse();
    if (!r.canceled && r.path) $('adbPathInput').value = r.path;
  };
  $('saveAdbPath').onclick = async () => {
    const p = $('adbPathInput').value.trim();
    const r = await window.api.adbSetPath(p);
    if (r.ok) { state.adbPath = p; state.adbVersion = r.version || ''; toast('ADB path saved', r.version || '', 'ok'); await init(true); }
    else toast('Invalid path', r.error || '', 'err');
  };
  $('browseScrcpy').onclick = async () => {
    const r = await window.api.scrcpyBrowse();
    if (!r.canceled && r.path) $('scrcpyPathInput').value = r.path;
  };
  $('saveScrcpyPath').onclick = async () => {
    const p = $('scrcpyPathInput').value.trim();
    const r = await window.api.scrcpySetPath(p);
    if (r.ok) { state.scrcpy = { found: true, path: p, version: r.version || '', bundled: false, checked: true }; toast('scrcpy path saved', r.version || '', 'ok'); renderSettings(view); }
    else toast('Invalid path', r.error || '', 'err');
  };
  $('useBundledScrcpy').onclick = async () => {
    const r = await window.api.scrcpyUseBundled();
    if (r.ok) { state.scrcpy = { found: true, path: r.path, version: r.version || '', bundled: true, checked: true }; toast('Using bundled scrcpy', r.version || '', 'ok'); renderSettings(view); }
    else toast('Not available', r.error || '', 'err');
  };
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------
function resetDeviceData() {
  state.info = null; state.users = []; state.current = null; state.deviceLoaded = false;
  state.apps = []; state.appsLoaded = false;
  state.services = []; state.servicesLoaded = false;
  state.mirrorOn = false;
}
async function selectDevice(serial) {
  state.serial = serial; state.picked = true; resetDeviceData();
  state.view = 'device'; updateNav();
  await loadDevice();
  if (state.view === 'device') renderView();
}
async function loadDevice() {
  if (!state.serial) return;
  progress(true);
  state.info = await window.api.deviceInfo(state.serial);
  const u = await window.api.listUsers(state.serial);
  if (!u.ok) toast('Could not read users', u.error || '', 'err');
  state.users = (u.users || []).sort((a, b) => a.id - b.id);
  state.current = u.current;
  state.deviceLoaded = true;
  progress(false);
  if (state.view === 'device' || state.view === 'users') renderView();
}
async function loadApps() {
  if (!state.serial) return;
  progress(true);
  if (state.view === 'apps') renderAppsView($('view'));
  const r = await window.api.listApps(state.serial);
  state.apps = r.ok ? r.apps : [];
  state.appsLoaded = true;
  progress(false);
  if (state.view === 'apps') renderAppsView($('view'));
}
async function loadServices() {
  if (!state.serial) return;
  progress(true);
  if (state.view === 'services') renderServicesView($('view'));
  const r = await window.api.listServices(state.serial);
  state.services = r.ok ? r.services : [];
  state.servicesLoaded = true;
  progress(false);
  if (state.view === 'services') renderServicesView($('view'));
}
async function refresh() {
  $('refreshBtn').classList.add('spinning'); progress(true);
  try {
    const r = await window.api.listDevices();
    state.devices = r.ok ? r.devices : [];
    const online = onlineDevices();
    if (online.length === 1) {
      if (state.serial !== online[0].serial) { state.serial = online[0].serial; resetDeviceData(); }
      state.picked = true;
    } else if (!online.find((d) => d.serial === state.serial)) {
      state.picked = false; state.serial = null; resetDeviceData();
    }
    renderView();
    if (state.picked && state.serial && !state.deviceLoaded) await loadDevice();
    if (state.view === 'apps' && state.picked && !state.appsLoaded) await loadApps();
    if (state.view === 'services' && state.picked && !state.servicesLoaded) await loadServices();
  } finally {
    $('refreshBtn').classList.remove('spinning'); progress(false);
  }
}

// ---------------------------------------------------------------------------
// Actions: users
// ---------------------------------------------------------------------------
async function doSwitch(id, btn) {
  lockUI(true); progress(true);
  const done = btnLoading(btn, 'Switching…');
  const r = await window.api.switchUser(state.serial, id);
  done(); lockUI(false); progress(false);
  if (r.ok) toast('Switched user', 'The phone is now on user ' + id + '.', 'ok');
  else if (r.blocked) confirmDialog({ title: 'Can’t switch to this profile over ADB', msg: r.error, okLabel: 'Got it', danger: false, onOk: () => closeModals() });
  else toast('Switch failed', r.error || '', 'err');
  await loadDevice();
}
async function doCreate() {
  const name = $('newUserName').value.trim();
  if (!name) { $('newUserName').focus(); return; }
  const done = btnLoading($('createConfirm'), 'Creating…'); progress(true);
  const r = await window.api.createUser(state.serial, name);
  progress(false); done(); closeModals();
  if (r.ok) toast('User created', 'New user "' + name + '"' + (r.id != null ? ' (id ' + r.id + ')' : '') + ' added.', 'ok');
  else toast('Create failed', r.error || '', 'err');
  $('newUserName').value = '';
  await loadDevice();
}
function askRemove(u) {
  confirmDialog({
    title: 'Remove ' + (u.name || 'user ' + u.id) + '?',
    msg: 'This permanently deletes user ' + u.id + ' and all of its apps and data. This cannot be undone.',
    okLabel: 'Remove',
    onOk: async () => {
      const done = btnLoading($('confirmOk'), 'Removing…'); progress(true);
      const r = await window.api.removeUser(state.serial, u.id);
      progress(false); done(); closeModals();
      if (r.ok) toast('User removed', 'User ' + u.id + ' was deleted.', 'ok');
      else toast('Remove failed', r.error || '', 'err');
      await loadDevice();
    }
  });
}
async function toggleSwitcher(enabled) {
  const t = $('switcherToggle'); t.disabled = true; progress(true);
  const r = await window.api.setSwitcher(state.serial, enabled);
  progress(false); t.disabled = false;
  if (r.ok) { toast('Updated', 'Quick Settings switcher ' + (enabled ? 'enabled' : 'disabled') + '.', 'ok'); if (state.info) state.info.switcher = enabled; }
  else { toast('Failed', r.error || '', 'err'); t.checked = !enabled; }
}

// ---------------------------------------------------------------------------
// Actions: apps
// ---------------------------------------------------------------------------
async function appSetEnabled(app, enable, btn) {
  lockUI(true); progress(true);
  const done = btnLoading(btn, enable ? 'Enabling…' : 'Disabling…');
  const r = await window.api.setAppEnabled(state.serial, app.package, enable);
  done(); lockUI(false); progress(false);
  if (r.ok) { toast(enable ? 'App enabled' : 'App disabled', app.package, 'ok'); await loadApps(); }
  else toast('Failed', r.error || '', 'err');
}
function appUninstall(app) {
  confirmDialog({
    title: 'Uninstall ' + window.friendlyAppName(app.package) + '?',
    msg: 'Removes "' + app.package + '" for the current user. The APK stays on the phone, so a factory reset can restore it.',
    warn: app.system ? 'This is a system app. Removing the wrong one can cause problems — only remove apps you recognise as bloatware.' : null,
    okLabel: 'Uninstall',
    onOk: async () => {
      const done = btnLoading($('confirmOk'), 'Uninstalling…'); progress(true);
      const r = await window.api.uninstallApp(state.serial, app.package);
      progress(false); done(); closeModals();
      if (r.ok) { toast('App uninstalled', app.package, 'ok'); await loadApps(); }
      else toast('Failed', r.error || '', 'err');
    }
  });
}
async function appReinstall(app, btn) {
  lockUI(true); progress(true);
  const done = btnLoading(btn, 'Restoring…');
  const r = await window.api.reinstallApp(state.serial, app.package);
  done(); lockUI(false); progress(false);
  if (r.ok) { toast('App restored', app.package, 'ok'); await loadApps(); }
  else toast('Failed', r.error || '', 'err');
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModals() { document.querySelectorAll('.modal-overlay').forEach((m) => m.classList.add('hidden')); }
function confirmDialog({ title, msg, warn, okLabel = 'Confirm', danger = true, onOk }) {
  $('confirmTitle').textContent = title;
  $('confirmMsg').textContent = msg;
  const w = $('confirmWarn');
  if (warn) { w.textContent = warn; w.classList.remove('hidden'); } else { w.classList.add('hidden'); }
  const ok = $('confirmOk');
  ok.textContent = okLabel;
  ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
  openModal('confirmModal');
  ok.onclick = onOk;
}

// ---------------------------------------------------------------------------
// Inline SVG icons
// ---------------------------------------------------------------------------
function iconPhone(s = 26) { return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="6" y="2.5" width="12" height="19" rx="2.6"/><line x1="10" y1="18.5" x2="14" y2="18.5"/></svg>`; }
function iconPlug() { return `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 2v6M15 2v6M7 8h10v3a5 5 0 0 1-10 0V8ZM12 16v6"/></svg>`; }
function iconRefresh() { return `<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M12 6V3L8 7l4 4V8a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z"/></svg>`; }
function iconPlus() { return `<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M11 11V5h2v6h6v2h-6v6h-2v-6H5v-2h6Z"/></svg>`; }
function iconSearch() { return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="6"/><line x1="20" y1="20" x2="15.5" y2="15.5"/></svg>`; }
function iconChevron() { return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 6l6 6-6 6"/></svg>`; }
function iconUsers() { return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 6"/><path d="M17.5 14.4A5.5 5.5 0 0 1 20.5 19"/></svg>`; }
function iconApps() { return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>`; }
function iconInfo() { return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="7.8" r="0.5" fill="currentColor" stroke="none"/></svg>`; }
function iconCast(s = 20) { return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="12.5" rx="2.2"/><path d="M2.5 20.5a4 4 0 0 1 4 4" transform="translate(0 -4)"/><path d="M2.5 16.5a8 8 0 0 1 8 8" transform="translate(0 -4)"/><circle cx="3.2" cy="20.3" r="0.9" fill="currentColor" stroke="none"/></svg>`; }
function iconCastOn(s = 20) { return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="12.5" rx="2.2" fill="currentColor" fill-opacity="0.12"/><path d="M8 9.5l4 2.7-4 2.7z" fill="currentColor" stroke="none"/><path d="M2.5 20.5a4 4 0 0 1 4 4" transform="translate(0 -4)"/></svg>`; }
function iconStop(s = 16) { return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>`; }
function iconDownload(s = 15) { return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11m0 0l4-4m-4 4l-4-4"/><path d="M4 18.5h16"/></svg>`; }
function iconBack() { return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6l-6 6 6 6"/></svg>`; }
function iconHome() { return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 11l8-6.5 8 6.5"/><path d="M6 10v9h12v-9"/></svg>`; }
function iconRecents() { return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="5" y="5" width="14" height="14" rx="2.2"/></svg>`; }
function iconVol(up) { return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3l4-3.5v12l-4-3.5H4z"/>${up ? '<path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>' : '<path d="M16 10l4 4m0-4l-4 4"/>'}</svg>`; }
function iconPower() { return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.5 7a8 8 0 1 0 11 0"/></svg>`; }
function iconShot() { return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="7" width="18" height="13" rx="2.5"/><circle cx="12" cy="13.5" r="3.4"/><path d="M8.5 7l1.2-2.2h4.6L15.5 7"/></svg>`; }
function skeletons(n) { let s = ''; for (let i = 0; i < n; i++) s += '<div class="skeleton-card" style="margin-bottom:10px"></div>'; return s; }

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function init(quiet) {
  const s = await window.api.adbStatus();
  state.adbFound = s.found; state.adbPath = s.path || ''; state.adbVersion = s.version || '';
  if (!s.found) { renderView(); return; }
  await refresh();
}

document.querySelectorAll('.nav-item').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
$('refreshBtn').onclick = refresh;
$('deviceSelect').onchange = (e) => selectDevice(e.target.value);
$('createConfirm').onclick = doCreate;
$('newUserName').addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModals));
document.querySelectorAll('.modal-overlay').forEach((ov) => ov.addEventListener('mousedown', (e) => { if (e.target === ov) closeModals(); }));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModals(); });

// Auto-detect device connect/disconnect
setInterval(async () => {
  if (state.busy) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT') return;
  if (document.querySelector('.modal-overlay:not(.hidden)')) return;
  const r = await window.api.listDevices();
  if (!r.ok) return;
  const before = state.devices.map((d) => d.serial + d.state).join(',');
  const after = r.devices.map((d) => d.serial + d.state).join(',');
  if (before !== after) refresh();
}, 6000);

// A mirror window was closed (by the user or an error) — sync UI
window.api.onMirrorClosed((data) => {
  if (data && data.serial === state.serial) {
    state.mirrorOn = false;
    if (state.view === 'mirror') renderMirrorView($('view'));
  }
  if (data && data.error) toast('Mirror closed', data.error, 'err');
});

// Splash → app
window.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => { $('splash').classList.add('hide'); setTimeout(() => $('splash').remove(), 450); }, 1600);
  init();
});
