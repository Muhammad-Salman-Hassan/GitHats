'use strict';
const { spawn } = require('node:child_process');

// Apps opened from Finder get a minimal PATH, so add the usual install places.
function childEnv(extra) {
  const env = { ...process.env, ...extra };
  if (process.platform === 'darwin') {
    env.PATH = [env.PATH, '/usr/local/bin', '/opt/homebrew/bin'].filter(Boolean).join(':');
  }
  return env;
}

/** Run a program without a shell. Never rejects on a non-zero exit code. */
function run(cmd, args, { env, timeout = 20000, signal } = {}, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: childEnv(env), windowsHide: true, timeout, signal });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.on('error', (e) => {
      if (e.code === 'ENOENT') e.message = `${cmd} was not found. Install it, then restart GitHats.`;
      reject(e);
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

/** Run git and throw its own error text when it fails with an unexpected code. */
async function git(args, { okCodes = [0], ...opts } = {}, input) {
  const r = await run('git', args, opts, input);
  if (!okCodes.includes(r.code)) {
    throw new Error(r.stderr.trim() || `git ${args[0]} failed (exit code ${r.code})`);
  }
  return r;
}

module.exports = { run, git, childEnv };
