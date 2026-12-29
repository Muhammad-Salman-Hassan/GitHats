'use strict';
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const slash = (p) => p.replace(/\\/g, '/');
const home = () => process.env.GITHATS_HOME || os.homedir();
const dataDir = () => process.env.GITHATS_DATA_DIR || path.join(home(), '.githats');
const sshDir = () => path.join(home(), '.ssh');

/** The file `git config --global` writes to. */
function globalConfigPath() {
  if (process.env.GIT_CONFIG_GLOBAL) return process.env.GIT_CONFIG_GLOBAL;
  const main = path.join(home(), '.gitconfig');
  const xdg = path.join(process.env.XDG_CONFIG_HOME || path.join(home(), '.config'), 'git', 'config');
  return !fs.existsSync(main) && fs.existsSync(xdg) ? xdg : main;
}

module.exports = { slash, home, dataDir, sshDir, globalConfigPath };
