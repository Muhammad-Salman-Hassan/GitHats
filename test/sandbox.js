'use strict';
// Points git, ssh paths and GitHats at a throwaway folder, so tests never touch your real setup.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = function sandbox(gitconfig = '') {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'githats-test-')));
  const config = path.join(root, 'gitconfig');
  Object.assign(process.env, {
    GITHATS_HOME: root, GITHATS_DATA_DIR: path.join(root, 'data dir'),
    GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1',
  });
  fs.writeFileSync(config, gitconfig);
  return { root, config, read: () => fs.readFileSync(config, 'utf8'), dispose: () => fs.rmSync(root, { recursive: true, force: true }) };
};
