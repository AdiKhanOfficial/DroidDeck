'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  adbStatus: () => ipcRenderer.invoke('adb:status'),
  adbSetPath: (p) => ipcRenderer.invoke('adb:setPath', p),
  adbBrowse: () => ipcRenderer.invoke('adb:browse'),
  listDevices: () => ipcRenderer.invoke('devices:list'),
  deviceInfo: (serial) => ipcRenderer.invoke('device:info', serial),
  listUsers: (serial) => ipcRenderer.invoke('users:list', serial),
  createUser: (serial, name) => ipcRenderer.invoke('users:create', serial, name),
  switchUser: (serial, id) => ipcRenderer.invoke('users:switch', serial, id),
  removeUser: (serial, id) => ipcRenderer.invoke('users:remove', serial, id),
  setSwitcher: (serial, enabled) => ipcRenderer.invoke('switcher:set', serial, enabled),
  listApps: (serial) => ipcRenderer.invoke('apps:list', serial),
  setAppEnabled: (serial, pkg, enable) => ipcRenderer.invoke('apps:setEnabled', serial, pkg, enable),
  uninstallApp: (serial, pkg) => ipcRenderer.invoke('apps:uninstall', serial, pkg),
  reinstallApp: (serial, pkg) => ipcRenderer.invoke('apps:reinstall', serial, pkg),
  listServices: (serial) => ipcRenderer.invoke('services:list', serial),
  forceStopApp: (serial, pkg) => ipcRenderer.invoke('services:forceStop', serial, pkg),

  // Screen mirroring (scrcpy)
  scrcpyStatus: () => ipcRenderer.invoke('scrcpy:status'),
  scrcpySetPath: (p) => ipcRenderer.invoke('scrcpy:setPath', p),
  scrcpyUseBundled: () => ipcRenderer.invoke('scrcpy:useBundled'),
  scrcpyBrowse: () => ipcRenderer.invoke('scrcpy:browse'),
  mirrorRunning: (serial) => ipcRenderer.invoke('mirror:running', serial),
  startMirror: (serial, opts) => ipcRenderer.invoke('mirror:start', serial, opts),
  stopMirror: (serial) => ipcRenderer.invoke('mirror:stop', serial),
  onMirrorClosed: (cb) => {
    const h = (_e, data) => cb(data);
    ipcRenderer.on('mirror:closed', h);
    return () => ipcRenderer.removeListener('mirror:closed', h);
  },

  // Quick device controls
  deviceKey: (serial, keycode) => ipcRenderer.invoke('device:key', serial, keycode),
  deviceScreenshot: (serial) => ipcRenderer.invoke('device:screenshot', serial),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url)
});
