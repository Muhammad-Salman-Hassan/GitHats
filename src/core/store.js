'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('./paths');

const EMPTY = {
  accounts: [], // { id, login, name, email, label, color, avatar, sshKey }
  defaultId: null,
  rules: [], // { id, path, accountId }
  projects: [], // repositories opened on the History page, latest first
  roots: [], // folders scanned by the repository check
  hostDefaults: {}, // service -> account used for its sign-in
  previous: {}, // Git settings GitHats replaced: key -> { was, set }
  settings: { closeToTray: true, guard: false, autoUpdate: true },
};

/** Bring a file saved by 0.1 or 0.2 up to date. */
function upgrade(s) {
  for (const a of s.accounts) a.host ||= 'github.com';
  const def = s.accounts.find((a) => a.id === s.defaultId);
  if (def && !s.hostDefaults[def.host]) s.hostDefaults[def.host] = def.id;
  if (s.previousSshCommand) s.previous['core.sshCommand'] = { was: s.previousSshCommand, set: null };
  delete s.previousSshCommand;
  return s;
}

const file = () => path.join(dataDir(), 'state.json');

function load() {
  let text;
  try {
    text = fs.readFileSync(file(), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return structuredClone(EMPTY);
    throw e;
  }
  try {
    const s = JSON.parse(text);
    return upgrade({ ...structuredClone(EMPTY), ...s, settings: { ...EMPTY.settings, ...s.settings } });
  } catch {
    // Keep the unreadable file so nothing is lost.
    fs.renameSync(file(), `${file()}.broken-${Date.now()}`);
    return structuredClone(EMPTY);
  }
}

function save(state) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file());
}

module.exports = { load, save };
