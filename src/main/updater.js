'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const EVERY = 12 * 60 * 60 * 1000;

/**
 * Updates come from the project's GitHub releases. The address is written into
 * the app when it is built for release, so other builds have updates off.
 * mode: 'off' (no address), 'notify' (portable and Mac: opens the download
 * page), 'auto' (installed on Windows).
 */
function createUpdater({ enabled, onChange }) {
  const file = path.join(process.resourcesPath, 'app-update.yml');
  const config = app.isPackaged && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const field = (name) => new RegExp(`^${name}: ['"]?([\\w.-]+)['"]?\\s*$`, 'm').exec(config || '')?.[1];
  const page = field('owner') && field('repo') ? `https://github.com/${field('owner')}/${field('repo')}/releases/latest` : null;
  const manual = process.platform === 'darwin' || Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
  const state = { mode: !config ? 'off' : manual ? 'notify' : 'auto', status: 'idle', version: null, percent: 0, page };
  const set = (change) => { Object.assign(state, change); onChange(); };
  let updater;

  if (config) {
    updater = require('electron-updater').autoUpdater;
    updater.logger = null;
    updater.autoDownload = state.mode === 'auto';
    updater.autoInstallOnAppQuit = state.mode === 'auto';
    updater.on('update-not-available', () => set({ status: 'current' }));
    updater.on('update-available', (i) => set({ status: state.mode === 'auto' ? 'downloading' : 'available', version: i.version, percent: 0 }));
    updater.on('download-progress', (p) => { if (Math.round(p.percent) !== state.percent) set({ percent: Math.round(p.percent) }); });
    updater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version }));
    updater.on('error', () => set({ status: 'error' }));
  }
  async function check() {
    if (!updater || ['checking', 'downloading', 'ready'].includes(state.status)) return;
    set({ status: 'checking' });
    await updater.checkForUpdates().catch(() => {}); // the error event reports it
  }
  const auto = () => { if (enabled()) check(); };
  setTimeout(auto, 5000).unref?.();
  setInterval(auto, EVERY).unref?.();

  return { state: () => ({ ...state }), check, install: () => { if (state.status === 'ready') updater.quitAndInstall(true, true); } };
}

module.exports = { createUpdater };
