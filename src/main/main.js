'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Tray, Menu, Notification, clipboard, dialog, ipcMain, nativeImage, nativeTheme, shell } = require('electron');
const { App } = require('../core/app');
const { backupDir } = require('../core/gitconfig');
const { sshDir } = require('../core/paths');
const { HOSTS } = require('../core/hosts');
const history = require('../core/history');
const insights = require('../core/insights');
const { createUpdater } = require('./updater');

const asset = (f) => path.join(__dirname, '..', '..', 'assets', f);
const isMac = process.platform === 'darwin';
const hidden = process.argv.includes('--hidden');
let core;
let win;
let tray;
let updater;
let quitting = false;

const LINKS = {
  newRepo: 'https://github.com/new',
  git: 'https://git-scm.com/downloads',
  manager: 'https://github.com/git-ecosystem/git-credential-manager/releases/latest',
};

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 720, minHeight: 520, show: false,
    title: 'GitHats', icon: asset('icon.png'), autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1d26' : '#f6f6fa',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  win.on('close', (e) => {
    if (quitting || !tray || !core.state.settings.closeToTray) return;
    e.preventDefault();
    win.hide();
  });
  win.on('closed', () => { win = null; });
}

function showWindow() {
  if (!win) createWindow();
  else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
}

const notify = (title, body) => { if (Notification.isSupported()) new Notification({ title, body, icon: asset('icon.png') }).show(); };

function refreshTray() {
  if (!tray) return;
  const { accounts, defaultId } = core.state;
  const active = accounts.find((a) => a.id === defaultId);
  tray.setToolTip(active ? `GitHats: ${active.label || active.login}` : 'GitHats');
  tray.setContextMenu(Menu.buildFromTemplate([
    ...accounts.map((a) => ({
      label: a.label ? `${a.label}  (${a.login})` : a.login, type: 'radio', checked: a.id === defaultId,
      click: async () => {
        try {
          await core.switchTo(a.id);
          notify(`Switched to ${a.label || a.login}`, `Commits now use ${a.email}`);
        } catch (e) { notify('Could not switch account', e.message); }
        changed();
      },
    })),
    ...(accounts.length ? [] : [{ label: 'No accounts yet', enabled: false }]),
    { type: 'separator' },
    { label: 'Open GitHats', click: showWindow },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function changed() {
  refreshTray();
  win?.webContents.send('changed');
}

async function pickFolder(title) {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}

/** The only things the window may ask for. */
const api = {
  importable: () => core.importable(),
  lookup: (login, host) => core.lookup(login, host),
  signInStatus: (id) => core.signInStatus(id),
  clone: (id, address, folder) => core.clone(id, address, folder, (p) => win?.webContents.send('progress', p)),
  cancelClone: () => core.cancelClone(),
  oldCommits: () => core.oldCommits(),
  openProject: (folder) => core.openProject(folder),
  forgetProject: (folder) => core.forgetProject(folder),
  initProject: (folder) => history.init(folder),
  readProject: (repo, limit) => history.read(repo, limit),
  searchProject: (repo, text) => history.search(repo, text),
  commitProject: (repo, hash) => history.commit(repo, hash),
  diffProject: (repo, where, file) => history.diff(repo, where, file),
  insightsProject: (repo) => insights.overview(repo),
  fileHistoryProject: (repo, file) => insights.fileLog(repo, file),
  blameProject: (repo, file) => insights.blame(repo, file),
  compareProject: (repo, a, b) => insights.compare(repo, a, b),
  recentProject: (repo) => insights.recent(repo),
  tidyListProject: (repo, hash) => insights.tidyList(repo, hash),
  actProject: (repo, name, args) => history.act(repo, name, args),
  trashProjectFiles: async (repo, files) => {
    for (const file of files) {
      const full = path.resolve(repo, String(file));
      if (!full.startsWith(path.resolve(repo) + path.sep)) throw new Error('That file is outside the project.');
      await shell.trashItem(full);
    }
  },
  updateState: () => updater.state(),
  checkUpdate: () => updater.check(),
  installUpdate: () => updater.install(),
  signIn: (login) => core.signIn(login),
  cancelSignIn: () => core.cancelSignIn(),
  saveToken: (token, host, email) => core.saveToken(token, host, email),
  scan: () => core.scan(),
  fixRepo: (repo) => core.fixRepo(repo),
  sshInfo: (id) => core.sshInfo(id),
  testSsh: (id) => core.testSsh(id),
  snapshot: () => core.snapshot(),
  system: async () => ({
    ...await core.system(), version, platform: process.platform,
    openAtLogin: app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin, canOpenAtLogin: app.isPackaged,
  }),
  pickFolder: () => pickFolder('Choose a folder'),
  pickSshKey: async (id) => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a private SSH key', defaultPath: sshDir(), properties: ['openFile', 'showHiddenFiles'] });
    if (r.canceled) return false;
    await core.useSshKey(id, r.filePaths[0]);
    return true;
  },
  copy: (text) => clipboard.writeText(String(text)),
  /** Opens one of the app's own links; the window cannot pass an address. */
  open: (name, host) => {
    const links = { ...LINKS, release: updater.state().page, ...(Object.hasOwn(HOSTS, host || '') ? HOSTS[host].links : {}) };
    if (Object.hasOwn(links, name) && links[name]) return shell.openExternal(links[name]);
  },
  showBackups: () => { fs.mkdirSync(backupDir(), { recursive: true }); return shell.openPath(backupDir()); },
  showRepo: (repo) => { if (fs.existsSync(path.join(String(repo), '.git'))) shell.showItemInFolder(path.join(String(repo), '.git')); },
  setOpenAtLogin: (on) => app.setLoginItemSettings({ openAtLogin: Boolean(on), args: ['--hidden'] }),
};
for (const name of ['addAccount', 'editAccount', 'removeAccount', 'switchTo', 'setRule', 'removeRule', 'createSshKey',
  'forgetSshKey', 'setSigning', 'addRoot', 'removeRoot', 'setSetting', 'detach']) {
  api[name] = async (...args) => {
    try { return await core[name](...args); } finally { refreshTray(); }
  };
}

ipcMain.handle('call', async (event, method, args) => {
  if (event.senderFrame !== win?.webContents.mainFrame || !Object.hasOwn(api, method)) return { error: 'Not allowed.' };
  try {
    return { value: await api[method](...args) };
  } catch (e) {
    return { error: e.message };
  }
});

const { version } = require('../../package.json');

const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** One copy runs at a time, and the newest version wins, whichever was opened first. */
async function takeLock() {
  for (const pause of [1500, 3000]) {
    if (app.requestSingleInstanceLock({ version })) return true;
    await new Promise((done) => setTimeout(done, pause)); // time for an older copy to close
  }
  return app.requestSingleInstanceLock({ version });
}

async function start() {
  if (!await takeLock()) { app.quit(); return; }
  app.on('second-instance', (_event, _argv, _cwd, other) => {
    if (other?.version && newer(other.version, version)) {
      app.releaseSingleInstanceLock();
      app.quit();
    } else showWindow();
  });
  app.on('activate', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('io.github.githats');
    if (!isMac) Menu.setApplicationMenu(null);
    core = new App();
    updater = createUpdater({ enabled: () => core.state.settings.autoUpdate, onChange: () => win?.webContents.send('update') });
    createWindow();
    const image = nativeImage.createFromPath(asset(isMac ? 'trayTemplate.png' : 'tray.png'));
    tray = new Tray(image);
    tray.on('click', () => { if (!isMac) showWindow(); });
    refreshTray();
  }).catch((e) => { dialog.showErrorBox('GitHats could not start', e.message); app.exit(1); });
}
start();
