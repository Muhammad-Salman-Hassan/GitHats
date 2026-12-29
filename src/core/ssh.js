'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run, git } = require('./run');
const { slash, dataDir, sshDir } = require('./paths');
const { HOSTS, host } = require('./hosts');

const confDir = () => path.join(dataDir(), 'ssh');

/**
 * Write an ssh config that only changes the given accounts' services and then
 * includes the user's own config, so other hosts behave exactly as before.
 * Returns the command that makes git use it.
 */
function writeConfig(name, accounts) {
  fs.mkdirSync(confDir(), { recursive: true });
  const known = path.join(confDir(), 'known_hosts');
  fs.writeFileSync(known, Object.values(HOSTS).map((h) => `${h.hostKey}\n`).join(''));
  const file = path.join(confDir(), `${name}.conf`);
  fs.writeFileSync(file, [
    '# Written by GitHats. Changes here are overwritten.',
    ...accounts.flatMap((a) => [
      `Host ${host(a.host).aliases}`,
      '  User git',
      `  IdentityFile "${slash(a.sshKey)}"`,
      '  IdentitiesOnly yes',
      `  UserKnownHostsFile ~/.ssh/known_hosts "${slash(known)}"`,
      '',
    ]),
    'Host *',
    '  Include ~/.ssh/config',
    ...(process.platform === 'win32' ? [] : ['  Include /etc/ssh/ssh_config']),
    '',
  ].join('\n'));
  // git runs core.sshCommand through a shell, so quote the path for sh.
  return `ssh -F '${slash(file).replace(/'/g, `'\\''`)}'`;
}

/** Which keys apply when `account` is in use: its own, plus the main account of each other service. */
function keysFor(state, account) {
  const others = Object.entries(state.hostDefaults).filter(([h]) => h !== account?.host)
    .map(([, id]) => state.accounts.find((a) => a.id === id));
  return [account, ...others].filter((a) => a?.sshKey);
}

/** Prefer the ssh tools bundled with Git on Windows: they are what git itself uses. */
async function tool(name) {
  if (process.platform !== 'win32') return name;
  const { stdout } = await git(['--exec-path']);
  const bundled = path.resolve(stdout.trim(), '..', '..', '..', 'usr', 'bin', `${name}.exe`);
  return fs.existsSync(bundled) ? bundled : name;
}

async function createKey(account) {
  fs.mkdirSync(sshDir(), { recursive: true, mode: 0o700 });
  const base = path.join(sshDir(), `githats_${account.host === 'github.com' ? '' : `${host(account.host).name.toLowerCase()}_`}${account.login}`);
  let file = base;
  for (let n = 2; fs.existsSync(file) || fs.existsSync(`${file}.pub`); n++) file = `${base}_${n}`;
  const r = await run(await tool('ssh-keygen'),
    ['-t', 'ed25519', '-N', '', '-C', `${account.login} (GitHats)`, '-f', slash(file)]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'Could not create the SSH key.');
  return file;
}

function publicKey(keyFile) {
  const pub = `${keyFile}.pub`;
  if (!fs.existsSync(pub)) throw new Error(`No public key found next to it (${path.basename(pub)}).`);
  const text = fs.readFileSync(pub, 'utf8').trim();
  if (!/^(ssh-|ecdsa-|sk-)/.test(text)) throw new Error('That file is not an SSH public key.');
  return text;
}

/** Ask the service which account the key belongs to. */
async function test(account) {
  const name = `test-${account.id}`;
  writeConfig(name, [account]);
  const service = host(account.host).name;
  const r = await run(await tool('ssh'), ['-F', slash(path.join(confDir(), `${name}.conf`)),
    '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-T', `git@${account.host}`], { timeout: 25000 });
  const hi = /(?:Hi |Welcome to GitLab, @)([^!]+)!/.exec(r.stdout + r.stderr);
  if (hi) {
    const ok = hi[1].toLowerCase() === account.login.toLowerCase();
    return { ok, message: ok ? `Connected to ${service} as ${hi[1]}.` : `This key belongs to ${hi[1]}, not ${account.login}.` };
  }
  if (/authenticated via/.test(r.stdout + r.stderr)) return { ok: true, message: `Connected to ${service}. It does not say which account the key belongs to.` };
  if (/Permission denied/.test(r.stderr)) {
    return { ok: false, message: `${service} does not know this key yet. Add the public key there, then test again.` };
  }
  return { ok: false, message: r.stderr.trim().split('\n').pop() || `Could not reach ${service}.` };
}

module.exports = { writeConfig, keysFor, createKey, publicKey, test };
