'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./run');
const { slash, dataDir, globalConfigPath } = require('./paths');
const { HOSTS } = require('./hosts');
const ssh = require('./ssh');
const guard = require('./guard');

const credUser = (host) => `credential.https://${host}.username`;
const BITBUCKET_PROVIDER = 'credential.https://bitbucket.org.provider';
const KEEP_BACKUPS = 20;
const identityDir = () => path.join(dataDir(), 'identities');
const backupDir = () => path.join(dataDir(), 'backups');

const editor = (file) => ({
  get: async (key) => (await git(['config', '--file', file, '--get', key], { okCodes: [0, 1] })).stdout.replace(/\n$/, '') || null,
  set: (key, value) => git(['config', '--file', file, '--replace-all', key, value]),
  add: (key, value) => git(['config', '--file', file, '--add', key, value]),
  unset: (key) => git(['config', '--file', file, '--unset-all', key], { okCodes: [0, 5] }),
});

/** What git will really use outside any folder rule. */
async function current(host = 'github.com') {
  const file = globalConfigPath();
  if (!fs.existsSync(file)) return { name: null, email: null, login: null };
  const c = editor(file);
  return { name: await c.get('user.name'), email: await c.get('user.email'), login: await c.get(credUser(host)) };
}

function backup(file) {
  if (!fs.existsSync(file)) return;
  fs.mkdirSync(backupDir(), { recursive: true });
  const text = fs.readFileSync(file);
  const old = fs.readdirSync(backupDir()).filter((f) => f.startsWith('gitconfig-')).sort();
  if (old.length && fs.readFileSync(path.join(backupDir(), old.at(-1))).equals(text)) return;
  fs.writeFileSync(path.join(backupDir(), `gitconfig-${new Date().toISOString().replace(/[:.]/g, '-')}`), text, { mode: 0o600 });
  // Always keep the first one: it is the file from before GitHats touched it.
  for (const f of old.slice(1, Math.max(1, old.length + 2 - KEEP_BACKUPS))) fs.unlinkSync(path.join(backupDir(), f));
}

/** Folder path -> includeIf key. Escapes the wildcard characters git understands. */
const ruleKey = (folder) => {
  const p = slash(folder).replace(/\/+$/, '').replace(/[[\]*?]/g, '\\$&');
  return `includeIf.gitdir/i:${p}/.path`;
};

/** Signing settings for an account that signs its commits. */
const signing = (a) => (a?.sign && a.sshKey
  ? { 'gpg.format': 'ssh', 'user.signingkey': slash(a.sshKey), 'commit.gpgsign': 'true' } : {});
const SIGN_KEYS = { 'gpg.format': 'openpgp', 'user.signingkey': null, 'commit.gpgsign': 'false' };

/** Settings for one folder account. Undoes whatever the main account set globally. */
async function writeIdentity(state, account) {
  fs.mkdirSync(identityDir(), { recursive: true });
  const file = path.join(identityDir(), `${account.id}.gitconfig`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, '# Written by GitHats. Changes here are overwritten.\n');
  const c = editor(tmp);
  await c.set('user.name', account.name);
  await c.set('user.email', account.email);
  await c.set(credUser(account.host), account.login);
  if (state.settings.guard) await c.set('githats.email', account.email);

  const was = (key) => state.previous[key]?.was;
  const keys = ssh.keysFor(state, account);
  if (keys.length) await c.set('core.sshCommand', ssh.writeConfig(`folder-${account.id}`, keys));
  else if (state.previous['core.sshCommand']) await c.set('core.sshCommand', was('core.sshCommand') || 'ssh');

  const sign = signing(account);
  for (const [key, off] of Object.entries(SIGN_KEYS)) {
    const value = sign[key] ?? (state.previous[key] ? was(key) ?? off : null);
    if (value !== null) await c.set(key, value);
  }
  fs.renameSync(tmp, file);
  return file;
}

/**
 * Make the global git config match `next`. All edits happen on a copy that
 * replaces the real file at the end, so a failure leaves git untouched.
 * Updates next.previous.
 */
async function apply(next, prev) {
  const target = fs.existsSync(globalConfigPath()) ? fs.realpathSync(globalConfigPath()) : globalConfigPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const before = fs.existsSync(target) ? fs.readFileSync(target) : null;
  const tmp = `${target}.githats-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, before || '', { mode: 0o600 });
    const c = editor(tmp);
    const account = (s, id) => s.accounts.find((a) => a.id === id);
    const def = account(next, next.defaultId);
    const old = account(prev, prev.defaultId);

    /** Set a setting the user may already have, remembering theirs; null puts theirs back. */
    const manage = async (key, value) => {
      const now = await c.get(key);
      const ours = Boolean(now) && now.includes(`${slash(dataDir())}/`);
      const saved = next.previous[key];
      if (value !== null) {
        if (!saved) next.previous[key] = { was: ours ? null : now, set: value };
        else {
          if (now !== saved.set && !ours) saved.was = now;
          saved.set = value;
        }
        if (now !== value) await c.set(key, value);
      } else if (saved || ours) {
        if (ours || now === saved.set) {
          if (saved?.was) await c.set(key, saved.was);
          else await c.unset(key);
        }
        delete next.previous[key];
      }
    };

    // 1. The account used everywhere else.
    if (def) {
      await c.set('user.name', def.name);
      await c.set('user.email', def.email);
    } else if (old) {
      for (const [key, value] of [['user.name', old.name], ['user.email', old.email]]) {
        if (await c.get(key) === value) await c.unset(key);
      }
    }
    for (const host of Object.keys(HOSTS)) {
      const login = account(next, next.hostDefaults[host])?.login;
      const before = account(prev, prev.hostDefaults[host])?.login;
      if (login) await c.set(credUser(host), login);
      else if (before && await c.get(credUser(host)) === before) await c.unset(credUser(host));
    }
    const keys = ssh.keysFor(next, def);
    await manage('core.sshCommand', keys.length ? ssh.writeConfig('global', keys) : null);
    const sign = signing(def);
    for (const key of Object.keys(SIGN_KEYS)) await manage(key, sign[key] ?? null);
    // Credential Manager's own Bitbucket sign-in rejects API tokens; the generic one stores them as they are.
    const inUse = [...Object.values(next.hostDefaults), ...next.rules.map((r) => r.accountId)];
    await manage(BITBUCKET_PROVIDER, inUse.some((id) => account(next, id)?.host === 'bitbucket.org') ? 'generic' : null);

    await manage('core.hooksPath', next.settings.guard ? slash(guard.install()) : null);
    for (const key of ['githats.email', 'githats.mine', 'githats.hookspath']) await c.unset(key);
    if (next.settings.guard) {
      if (def) await c.set('githats.email', def.email);
      for (const email of new Set(next.accounts.map((a) => a.email.toLowerCase()))) await c.add('githats.mine', email);
      const theirs = next.previous['core.hooksPath'].was;
      if (theirs) await c.set('githats.hookspath', theirs);
    }

    // 2. Folder rules. Later includes win, so they go at the end of the file,
    //    shortest path first: a folder inside another one overrides it.
    const mine = `${slash(identityDir())}/`;
    const listed = await git(['config', '--file', tmp, '-z', '--get-regexp', '^includeif\\..*\\.path$'], { okCodes: [0, 1] });
    for (const entry of listed.stdout.split('\0').filter(Boolean)) {
      const nl = entry.indexOf('\n');
      const value = entry.slice(nl + 1);
      if (value.startsWith(mine)) {
        await git(['config', '--file', tmp, '--fixed-value', '--unset-all', entry.slice(0, nl), value], { okCodes: [0, 5] });
      }
    }
    const files = new Map();
    for (const rule of [...next.rules].sort((a, b) => a.path.length - b.path.length)) {
      if (!files.has(rule.accountId)) files.set(rule.accountId, await writeIdentity(next, account(next, rule.accountId)));
      await c.add(ruleKey(rule.path), slash(files.get(rule.accountId)));
    }

    const after = fs.readFileSync(tmp);
    if (before ? before.equals(after) : !after.length) return;
    const latest = fs.existsSync(target) ? fs.readFileSync(target) : null;
    if (before ? !latest?.equals(before) : latest) {
      throw new Error('Your Git config was changed by another program at the same moment. Please try again.');
    }
    backup(target);
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

module.exports = { apply, current, backupDir };
