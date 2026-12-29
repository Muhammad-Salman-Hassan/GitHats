'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run, git } = require('./run');
const { slash } = require('./paths');
const { host, parseRemote } = require('./hosts');

const SKIP = new Set(['node_modules', 'appdata', 'library', '$recycle.bin', 'system volume information',
  'windows', 'program files', 'program files (x86)', 'programdata', 'vendor', 'venv', '__pycache__']);
const MAX_DEPTH = 6;
const MAX_REPOS = 500;

async function find(roots) {
  const found = new Set();
  let level = roots.map((r) => path.resolve(r));
  for (let depth = 0; depth <= MAX_DEPTH && level.length && found.size < MAX_REPOS; depth++) {
    const next = [];
    for (const dir of level) {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
      if (entries.some((e) => e.name === '.git')) {
        found.add(dir);
        if (found.size >= MAX_REPOS) break;
        continue;
      }
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase())) next.push(path.join(dir, e.name));
      }
    }
    level = next;
  }
  return [...found];
}

const norm = (p) => `${slash(p).replace(/\/+$/, '').toLowerCase()}/`;

function expectedAccount(state, repo) {
  const rule = state.rules.filter((r) => norm(repo).startsWith(norm(r.path)))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return state.accounts.find((a) => a.id === (rule ? rule.accountId : state.defaultId)) || null;
}

async function readConfig(repo) {
  const { stdout } = await git(['-C', repo, 'config', '--show-scope', '-z', '--get-regexp',
    '^(user\\.(name|email)|remote\\..*\\.url|core\\.hookspath)$'], { okCodes: [0, 1] });
  const parts = stdout.split('\0');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const nl = parts[i + 1].indexOf('\n');
    if (nl > 0) out.push({ scope: parts[i], key: parts[i + 1].slice(0, nl), value: parts[i + 1].slice(nl + 1) });
  }
  return out;
}

/** Unsaved and unpushed work. Compares with the last fetch; it does not go online. */
async function overview(repo) {
  const r = await run('git', ['-C', repo, '-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '--show-stash'],
    { env: { GIT_OPTIONAL_LOCKS: '0' } });
  if (r.code !== 0) return null;
  const o = { branch: null, changes: 0, ahead: 0, behind: 0, stashes: 0, unpublished: false };
  let upstream = false;
  let commits = true;
  for (const line of r.stdout.split('\n')) {
    if (line.startsWith('# branch.head ')) o.branch = line.slice(14);
    else if (line === '# branch.oid (initial)') commits = false;
    else if (line.startsWith('# branch.ab ')) {
      upstream = true;
      [, o.ahead, o.behind] = /\+(\d+) -(\d+)/.exec(line).map(Number);
    } else if (line.startsWith('# stash ')) o.stashes = Number(line.slice(8));
    else if (line && !line.startsWith('#')) o.changes++;
  }
  o.unpublished = commits && !upstream && o.branch !== '(detached)';
  return o;
}

async function inspect(state, repo) {
  const info = { path: repo, name: path.basename(repo) || repo, status: 'ok', issues: [], fixable: false,
    identity: null, remote: null, accountId: null, work: null, guarded: true };
  const probe = await run('git', ['-C', repo, 'rev-parse', '--git-dir']);
  if (probe.code !== 0) {
    info.status = 'unreadable';
    info.issues.push(/dubious ownership/.test(probe.stderr)
      ? 'Git refuses to open this folder because another user owns it.'
      : 'Git could not open this repository.');
    return info;
  }
  const [config, work] = await Promise.all([readConfig(repo), overview(repo)]);
  info.work = work;
  info.guarded = !config.some((c) => c.key === 'core.hookspath' && ['local', 'worktree'].includes(c.scope));
  const last = (key) => config.filter((c) => c.key === key).at(-1);
  const name = last('user.name');
  const email = last('user.email');
  info.identity = { name: name?.value || null, email: email?.value || null };
  const account = expectedAccount(state, repo);
  info.accountId = account?.id || null;

  const remotes = config.filter((c) => c.key.startsWith('remote.')).map((c) => ({ key: c.key, ...parseRemote(c.value) })).filter((r) => r.slug);
  const main = remotes.find((r) => r.key === 'remote.origin.url') || remotes[0];
  if (main) info.remote = { host: main.host, slug: main.slug, ssh: main.ssh };

  if (!account) {
    info.status = 'none';
    return info;
  }
  const wrongEmail = (email?.value || '').toLowerCase() !== account.email.toLowerCase();
  const wrongName = (name?.value || '') !== account.name;
  if (wrongEmail || wrongName) {
    const local = [wrongName && name, wrongEmail && email].some((c) => c && c.scope === 'local');
    info.issues.push(local
      ? `This repository has its own identity saved: ${info.identity.name || 'no name'} <${info.identity.email || 'no email'}>.`
      : `Commits here use ${info.identity.email || 'no email'} instead of ${account.email}.`);
    info.fixable = local;
    info.status = 'mismatch';
  }
  const pinned = remotes.find((r) => r.host === account.host && r.user && !r.secret && r.user.toLowerCase() !== account.login.toLowerCase());
  if (pinned) {
    info.issues.push(`The remote address signs in as ${pinned.user}.`);
    info.fixable = true;
    info.status = 'mismatch';
  }
  if (remotes.some((r) => r.secret)) {
    info.issues.push('A password or token is saved in the remote address. Remove it, and revoke it on GitHub if you shared this folder.');
    if (info.status === 'ok') info.status = 'note';
  }
  const sameHost = main?.host === account.host;
  if (main && !sameHost && !state.hostDefaults[main.host]) {
    info.issues.push(`This project is on ${host(main.host).name}, but ${account.label || account.login} is a ${host(account.host).name} account.`);
    if (info.status === 'ok') info.status = 'note';
  }
  if (sameHost && main.ssh && !account.sshKey) {
    info.issues.push(`Uses SSH, but ${account.label || account.login} has no SSH key set up here.`);
    if (info.status === 'ok') info.status = 'note';
  }
  return info;
}

async function scan(state) {
  const repos = await find(state.roots);
  const out = new Array(repos.length);
  let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < repos.length) {
      const n = i++;
      out[n] = await inspect(state, repos[n]);
    }
  }));
  return out;
}

/** Drop settings saved inside the repository so the expected account applies. */
async function fix(state, repo) {
  const account = expectedAccount(state, repo);
  if (!account) throw new Error('Choose an account for this folder first.');
  const { stdout } = await git(['-C', repo, 'rev-parse', '--git-common-dir']);
  const file = path.resolve(repo, stdout.trim(), 'config');
  // The copy stays inside .git: it can contain anything the original did.
  if (!fs.existsSync(`${file}.before-githats`)) fs.copyFileSync(file, `${file}.before-githats`);
  for (const key of ['user.name', 'user.email']) {
    await git(['config', '--file', file, '--unset-all', key], { okCodes: [0, 5] });
  }
  for (const c of await readConfig(repo)) {
    const r = c.scope === 'local' && c.key.startsWith('remote.') && parseRemote(c.value);
    if (r && r.host === account.host && r.user && !r.secret && r.user.toLowerCase() !== account.login.toLowerCase()) {
      await git(['config', '--file', file, '--fixed-value', '--replace-all', c.key, c.value.replace(/\/\/[^@/]*@/, '//'), c.value]);
    }
  }
  return inspect(state, repo);
}

/** Past commits that were probably made with the wrong email. Only reads. */
async function oldCommits(state) {
  const mine = new Map(state.accounts.map((a) => [a.email.toLowerCase(), a]));
  const names = new Set(state.accounts.map((a) => a.name.toLowerCase()));
  const paths = await find(state.roots);
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < paths.length) {
      const repo = paths[i++];
      const account = expectedAccount(state, repo);
      if (!account) continue;
      const r = await run('git', ['-C', repo, 'log', '--all', '--no-mailmap', '--max-count=50000', '--format=%ae%x09%an%x09%cs'], { timeout: 60000 }).catch(() => null);
      if (!r || r.code !== 0) continue;
      const found = new Map();
      for (const line of r.stdout.split('\n')) {
        const [email = '', name = '', date = ''] = line.split('\t');
        const key = email.toLowerCase();
        if (!key || key === account.email.toLowerCase()) continue;
        const owner = mine.get(key);
        // An email of another account is certain; the same name with an unknown email is a guess.
        if (!owner && !names.has(name.toLowerCase())) continue;
        const e = found.get(key) || { email, name, count: 0, latest: '', accountId: owner?.id || null };
        e.count++;
        if (date > e.latest) e.latest = date;
        found.set(key, e);
      }
      if (found.size) out.push({ path: repo, name: path.basename(repo), accountId: account.id, emails: [...found.values()].sort((a, b) => b.count - a.count) });
    }
  }));
  return { checked: paths.length, repos: out.sort((a, b) => a.name.localeCompare(b.name)) };
}

module.exports = { oldCommits, scan, inspect, fix, find, parseRemote, expectedAccount };
