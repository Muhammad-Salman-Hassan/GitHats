'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { childEnv, run } = require('./run');
const { parseRemote } = require('./hosts');
const ssh = require('./ssh');

const read = (address, account) => {
  const text = String(address).trim();
  const target = parseRemote(/^[\w.-]+(\/[\w.-]+)+$/.test(text) && !parseRemote(`https://${text}`) ? `https://${account.host}/${text}` : /^[a-z]+:|@/i.test(text) ? text : `https://${text}`);
  if (!target) throw new Error('Paste a GitHub, GitLab or Bitbucket project address.');
  if (target.host !== account.host) throw new Error(`That project is on ${target.host}, but this account is on ${account.host}.`);
  return target;
};

/** Clone as one account, whatever the computer's current account is. */
async function clone(account, address, parent, { onProgress = () => {}, signal } = {}) {
  const target = read(address, account);
  const dest = path.join(path.resolve(String(parent)), target.slug.split('/').at(-1));
  if (!fs.existsSync(parent)) throw new Error('The folder to save into does not exist.');
  if (fs.existsSync(dest)) throw new Error(`There is already a folder called ${path.basename(dest)} there.`);

  const config = ['-c', `credential.https://${account.host}.username=${account.login}`];
  // Use the account's SSH key when it has one and an SSH address was pasted.
  const useSsh = target.ssh && account.sshKey;
  if (useSsh) config.push('-c', `core.sshCommand=${ssh.writeConfig(`test-${account.id}`, [account])}`);
  if (account.host === 'bitbucket.org') config.push('-c', 'credential.https://bitbucket.org.provider=generic');
  const url = useSsh ? `git@${target.host}:${target.slug}.git` : `https://${target.host}/${target.slug}.git`;

  let problem = '';
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('git', [...config, 'clone', '--progress', '--', url, dest],
        { env: childEnv({ GIT_TERMINAL_PROMPT: '0' }), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      const stop = () => {
        // git starts helpers of its own; on Windows they have to be stopped with it.
        if (process.platform === 'win32') run('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => {});
        else child.kill();
      };
      signal?.addEventListener('abort', stop, { once: true });
      child.stderr.setEncoding('utf8').on('data', (d) => {
        problem = (problem + d).slice(-4000);
        const m = [...d.matchAll(/(Receiving objects|Resolving deltas|Updating files):\s+(\d+)%/g)].at(-1);
        if (m) onProgress({ step: m[1], percent: Number(m[2]) });
      });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('clone'))));
    });
  } catch (e) {
    // Nothing was there before, so anything there now is an unfinished clone.
    await fs.promises.rm(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    if (signal?.aborted) return { cancelled: true };
    if (e.message !== 'clone') throw e;
    if (/not found|could not be found|may not have access/i.test(problem)) throw new Error(`Not found, or ${account.login} has no access to it.`);
    if (/could not read|Authentication failed|Permission denied/i.test(problem)) throw new Error(`${account.login} is not signed in. Sign in on the Accounts page, then try again.`);
    throw new Error(problem.trim().split(/[\r\n]+/).filter((l) => /^(fatal|error)/.test(l)).pop()?.replace(/^(fatal|error):\s*/, '') || 'The clone did not finish.');
  }
  return { path: dest };
}

module.exports = { clone, read };
