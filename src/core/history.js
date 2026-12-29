'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run, git } = require('./run');
const { pickLines, canSplit } = require('./patch');

const MINUTE = 60000;
const BASE = ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '-c', 'core.fsmonitor=false', '-c', 'i18n.logOutputEncoding=UTF-8'];
// No editor and no terminal: anything that would wait for typing carries on or fails instead.
const ENV = { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
const g = (repo, args, { env, ...opts } = {}, input) => git(['-C', repo, ...BASE, ...args], { timeout: 5 * MINUTE, env: { ...ENV, ...env }, ...opts }, input);
/** For commands given file names, so * and [ in a name mean themselves. */
const files = (repo, args, list, opts) => g(repo, [...args, '--', ...list], { env: { GIT_LITERAL_PATHSPECS: '1' }, ...opts });
const READ = { env: { GIT_OPTIONAL_LOCKS: '0' } };

const isHash = (v) => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(v);
function hashOf(v) {
  if (!isHash(v)) throw new Error('That commit was not found.');
  return v;
}
async function newName(repo, kind, name) {
  const n = String(name || '').trim().replace(/\s+/g, '-');
  const ok = n && !n.startsWith('-') && (await run('git', ['check-ref-format', `refs/${kind}/${n}`])).code === 0;
  if (!ok) throw new Error('That name cannot be used. Try letters, numbers, dashes and slashes.');
  return n;
}
async function existing(repo, ref) {
  if (!/^refs\/(heads|remotes|tags)\/[^\s]+$/.test(ref) || (await g(repo, ['show-ref', '--verify', '-q', ref], { okCodes: [0, 1, 128] })).code !== 0) throw new Error('That branch or tag no longer exists.');
  return ref;
}
const short = (ref) => ref.replace(/^refs\/(heads|remotes|tags)\//, '');

/** Find the repository a folder belongs to. */
async function open(folder) {
  const dir = path.resolve(String(folder));
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('That folder does not exist.');
  const r = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
  if (r.code === 0) return { path: path.resolve(r.stdout.trim()) };
  if (/dubious ownership/.test(r.stderr)) throw new Error('Git refuses to open this folder because another user owns it.');
  return { path: dir, notRepo: true };
}
const init = (folder) => git(['-c', 'init.defaultBranch=main', 'init', '-q', path.resolve(String(folder))]);

/* ---------- Reading ---------- */
const FORMAT = '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s';
const parseLog = (text) => text.split('\0').filter(Boolean).map((r) => {
  const [hash, parents, name, email, date, subject] = r.split('\x1f');
  return { hash: hash.trim(), parents: parents ? parents.split(' ') : [], name, email, date, subject };
});
const LOG = ['log', '-z', '--no-show-signature', FORMAT];

async function log(repo, limit, head) {
  const r = await g(repo, [...LOG, '--date-order', `--max-count=${limit}`, '--branches', '--remotes', '--tags', ...(head ? ['HEAD'] : [])], { ...READ, okCodes: [0, 128] });
  if (r.code === 0) return parseLog(r.stdout);
  if (/does not have any commits|bad default revision|ambiguous argument 'HEAD'/.test(r.stderr)) return [];
  throw new Error(r.stderr.trim());
}

async function search(repo, text) {
  const q = String(text).trim();
  if (!q) return [];
  const all = [...LOG, '--max-count=300', '-i', '--fixed-strings', '--branches', '--remotes', '--tags'];
  const found = await Promise.all([
    g(repo, [...all, `--grep=${q}`], READ), g(repo, [...all, `--author=${q}`], READ),
    /^[0-9a-f]{4,64}$/i.test(q) ? g(repo, [...LOG, '--max-count=1', q, '--'], { ...READ, okCodes: [0, 128] }) : { stdout: '' },
  ]);
  const seen = new Map(found.flatMap((r) => parseLog(r.stdout)).map((c) => [c.hash, c]));
  return [...seen.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 300);
}

async function refs(repo) {
  const { stdout } = await g(repo, ['for-each-ref', '--sort=refname',
    '--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream)%1f%(upstream:track,nobracket)%1f%(HEAD)%1f%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'], READ);
  return stdout.split('\n').filter(Boolean).map((l) => {
    const [ref, own, peeled, upstream, track, head, symref] = l.split('\x1f');
    const count = (word) => Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] || 0);
    return { ref, name: short(ref), kind: ref.split('/')[1], hash: peeled || own, upstream: upstream || null, gone: track === 'gone',
      ahead: count('ahead'), behind: count('behind'), current: head === '*', symref };
  }).filter((r) => !r.symref);
}

async function status(repo) {
  const { stdout } = await g(repo, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'], READ);
  const s = { branch: null, staged: [], unstaged: [], conflicts: [] };
  const parts = stdout.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith('# branch.head ')) s.branch = p.slice(14) === '(detached)' ? null : p.slice(14);
    else if (p.startsWith('? ')) s.unstaged.push({ path: p.slice(2), type: 'new', untracked: true });
    else if (p.startsWith('u ')) s.conflicts.push({ path: p.split(' ').slice(10).join(' '), type: 'conflict' });
    else if (p.startsWith('1 ') || p.startsWith('2 ')) {
      const [x, y] = p.slice(2, 4);
      const file = p.split(' ').slice(p[0] === '1' ? 8 : 9).join(' ');
      const from = p[0] === '2' ? parts[++i] : undefined;
      if (x !== '.') s.staged.push({ path: file, from, type: TYPES[x] || 'changed' });
      if (y !== '.') s.unstaged.push({ path: file, type: TYPES[y] || 'changed' });
    }
  }
  return s;
}
const TYPES = { A: 'new', M: 'changed', D: 'deleted', R: 'renamed', C: 'copied', T: 'changed' };

/** A merge, rebase, cherry-pick or revert that stopped half way. */
async function pending(repo) {
  const dir = (await g(repo, ['rev-parse', '--absolute-git-dir'], READ)).stdout.trim();
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase';
  if (has('MERGE_HEAD')) return 'merge';
  if (has('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (has('REVERT_HEAD')) return 'revert';
  return null;
}

async function read(repo, limit = 200) {
  const headHash = (await g(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { ...READ, okCodes: [0, 1, 128] })).stdout.trim() || null;
  const [commits, refList, work, op, stash, remotes, name, email] = await Promise.all([
    log(repo, Math.min(Math.max(Number(limit) || 200, 1), 20000), headHash), refs(repo), status(repo), pending(repo),
    g(repo, ['stash', 'list', '-z', '--format=%gd%x1f%s'], READ), g(repo, ['remote'], READ),
    g(repo, ['config', '--get', 'user.name'], { ...READ, okCodes: [0, 1] }), g(repo, ['config', '--get', 'user.email'], { ...READ, okCodes: [0, 1] }),
  ]);
  return { path: repo, name: path.basename(repo), head: headHash, commits, refs: refList, work, pending: op,
    stashes: stash.stdout.split('\0').filter(Boolean).map((l) => { const [id, text] = l.split('\x1f'); return { id, text }; }),
    remotes: remotes.stdout.split('\n').filter(Boolean), identity: { name: name.stdout.trim(), email: email.stdout.trim() } };
}

/** What a commit is compared with: its first parent, or nothing for the first commit. */
async function baseOf(repo, hash) {
  const parents = (await g(repo, ['rev-list', '--parents', '-n', '1', hashOf(hash)], READ)).stdout.trim().split(' ').slice(1);
  return parents[0] || (await g(repo, ['hash-object', '-t', 'tree', '--stdin'], READ)).stdout.trim();
}
const DIFF = ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--no-ext-diff', '--no-textconv', '-M'];

/** Files that differ between two commits, with line counts. */
async function between(repo, base, hash) {
  const [names, numbers] = await Promise.all([
    g(repo, [...DIFF, '-z', '--name-status', base, hash], READ), g(repo, [...DIFF, '-z', '--numstat', base, hash], READ)]);
  const counts = new Map();
  let parts = numbers.stdout.split('\0');
  for (let i = 0; i < parts.length - 1; i++) {
    const [add, del] = parts[i].split('\t');
    let name = parts[i].slice(add.length + del.length + 2);
    if (!name) { name = parts[i + 2]; i += 2; }
    counts.set(name, add === '-' ? { binary: true } : { add: Number(add), del: Number(del) });
  }
  parts = names.stdout.split('\0');
  const list = [];
  for (let i = 0; i < parts.length - 1;) {
    const t = parts[i++][0];
    const from = t === 'R' || t === 'C' ? parts[i++] : undefined;
    const file = parts[i++];
    list.push({ path: file, from, type: TYPES[t] || 'changed', ...counts.get(file) });
  }
  return list;
}

async function commit(repo, hash) {
  const base = await baseOf(repo, hash);
  const [body, list] = await Promise.all([g(repo, ['log', '-1', '--no-show-signature', '--format=%B%x1f%cn%x1f%ce%x1f%cI', hash], READ), between(repo, base, hash)]);
  const [message, name, email, date] = body.stdout.split('\x1f');
  return { hash, message: message.trim(), committer: { name, email, date: date.trim() }, files: list };
}

const MAX_DIFF = 400000;
/** where: a commit hash, 'staged', 'unstaged', or { base, head } for two commits. */
async function diff(repo, where, file) {
  const names = [file.from, file.path].filter(Boolean).map(String);
  let r;
  if (where === 'staged') r = await files(repo, [...DIFF, '--cached'], names, READ);
  else if (where === 'unstaged' && file.untracked) r = await files(repo, [...DIFF, '--no-index'], ['/dev/null', names[0]], { okCodes: [0, 1] });
  else if (where === 'unstaged') r = await files(repo, DIFF, names);
  else if (where?.base) r = await files(repo, [...DIFF, hashOf(where.base), hashOf(where.head)], names);
  else r = await files(repo, [...DIFF, await baseOf(repo, where), where], names);
  const cut = r.stdout.length > MAX_DIFF;
  const mine = where === 'staged' || (where === 'unstaged' && !file.untracked);
  return { text: r.stdout.slice(0, MAX_DIFF), cut, split: mine && !cut && canSplit(r.stdout) };
}

/* ---------- Changing ---------- */
const explain = (text) => {
  if (/would be overwritten/.test(text)) return 'You have changes that this would overwrite. Commit or stash them first.';
  if (/could not read (Username|Password)|Authentication failed/.test(text)) return 'The account for this folder is not signed in. Sign in on the Accounts page.';
  return text.split('\n').filter((l) => l.trim() && !/^(hint|remote: *$)/.test(l)).join('\n').replace(/^(fatal|error): /gm, '').slice(0, 900) || 'Git could not do that.';
};
const NET = { timeout: 15 * MINUTE };

async function current(repo) {
  const b = (await refs(repo)).find((r) => r.current);
  if (!b) throw new Error('You are not on a branch. Create a branch here first.');
  return b;
}
async function mainRemote(repo) {
  const list = (await g(repo, ['remote'])).stdout.split('\n').filter(Boolean);
  return list.includes('origin') ? 'origin' : list[0];
}
async function mergeCommit(repo, hash) {
  return (await g(repo, ['rev-list', '--parents', '-n', '1', hashOf(hash)])).stdout.trim().split(' ').length > 2 ? ['-m', '1'] : [];
}
/** refs/remotes/origin/feature/x -> [origin, feature/x]. Remote names may contain slashes. */
async function splitRemote(repo, ref) {
  const name = short(await existing(repo, ref));
  const remote = (await g(repo, ['remote'])).stdout.split('\n').filter((r) => r && name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
  if (!remote) throw new Error('That remote no longer exists.');
  return [remote, name.slice(remote.length + 1)];
}

const ACTIONS = {
  stage: (r, a) => files(r, ['add', '-A'], a.files),
  async unstage(r, a) {
    const born = (await g(r, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1, 128] })).stdout.trim();
    return files(r, born ? ['reset', '-q'] : ['rm', '-q', '-r', '--cached'], a.files);
  },
  /** Add or remove only some lines. text: the diff the person was looking at. */
  async pickLines(r, a) {
    const staged = a.where === 'staged';
    if ((await diff(r, staged ? 'staged' : 'unstaged', { path: a.path })).text !== a.text) throw new Error('This file changed since you opened it. Close this and open it again.');
    return g(r, ['apply', '--cached', '--whitespace=nowarn', ...(staged ? ['-R'] : []), '-'], {}, pickLines(a.text, a.lines, staged));
  },
  restoreFile: (r, a) => files(r, ['checkout', hashOf(a.hash)], a.files),
  tidy,
  discard: (r, a) => files(r, ['restore', '--worktree'], a.files),
  commit(r, a) {
    if (!String(a.message || '').trim()) throw new Error('Write a message for this commit.');
    return g(r, ['commit', '-q', '-F', '-', ...(a.amend ? ['--amend'] : [])], {}, a.message);
  },
  fetch: (r) => g(r, ['fetch', '--all', '--tags'], NET),
  async pull(r, a) {
    const b = await current(r);
    if (!b.upstream) throw new Error('This branch is not on the server yet. Push it first.');
    const how = { merge: '--no-rebase', rebase: '--rebase' }[a.how] || '--ff-only';
    try { return await g(r, ['pull', '--no-edit', how], NET); } catch (e) {
      if (how === '--ff-only' && /Not possible to fast-forward|[Dd]iverging/.test(e.message)) return { need: 'how' };
      throw e;
    }
  },
  async push(r, a) {
    const b = await current(r);
    let args;
    if (b.upstream && !b.gone) {
      const [remote, name] = await splitRemote(r, b.upstream);
      args = [remote, `HEAD:refs/heads/${name}`];
    } else {
      const remote = await mainRemote(r);
      if (!remote) return { need: 'remote' };
      args = ['-u', remote, `HEAD:refs/heads/${b.name}`];
    }
    try { return await g(r, ['push', ...(a.force ? ['--force-with-lease', '--force-if-includes'] : []), ...args], NET); } catch (e) {
      if (!a.force && /\[rejected\]/.test(e.message)) return { need: 'force' };
      throw e;
    }
  },
  addRemote(r, a) {
    const url = String(a.url || '').trim();
    if (!/^(https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/.test(url)) throw new Error('Paste an address that starts with https:// or git@.');
    return g(r, ['remote', 'add', 'origin', url]);
  },
  async branch(r, a) {
    const name = await newName(r, 'heads', a.name);
    const at = a.at ? [hashOf(a.at)] : [];
    return g(r, a.stay ? ['branch', name, ...at] : ['switch', '-c', name, ...at]);
  },
  async renameBranch(r, a) { return g(r, ['branch', '-m', short(await existing(r, a.ref)), await newName(r, 'heads', a.name)]); },
  async switch(r, a) {
    if (a.hash) return g(r, ['switch', '--detach', hashOf(a.hash)]);
    const ref = await existing(r, a.ref);
    if (ref.startsWith('refs/heads/')) return g(r, ['switch', short(ref)]);
    const [, name] = await splitRemote(r, ref);
    const local = (await refs(r)).some((b) => b.ref === `refs/heads/${name}`);
    return g(r, local ? ['switch', name] : ['switch', '-c', name, '--track', short(ref)]);
  },
  async deleteBranch(r, a) {
    const ref = await existing(r, a.ref);
    if (ref.startsWith('refs/remotes/')) {
      const [remote, name] = await splitRemote(r, ref);
      return g(r, ['push', remote, '--delete', `refs/heads/${name}`], NET);
    }
    try { return await g(r, ['branch', a.force ? '-D' : '-d', '--', short(ref)]); } catch (e) {
      if (!a.force && /not fully merged/.test(e.message)) return { need: 'force' };
      throw e;
    }
  },
  merge: async (r, a) => g(r, ['merge', '--no-edit', a.hash ? hashOf(a.hash) : await existing(r, a.ref)]),
  rebase: async (r, a) => g(r, ['rebase', '--autostash', a.hash ? hashOf(a.hash) : await existing(r, a.ref)]),
  cherryPick: async (r, a) => g(r, ['cherry-pick', ...await mergeCommit(r, a.hash), a.hash]),
  revert: async (r, a) => g(r, ['revert', '--no-edit', ...await mergeCommit(r, a.hash), a.hash]),
  reset(r, a) {
    if (!['soft', 'mixed', 'hard'].includes(a.mode)) throw new Error('Choose what happens to your changes.');
    return g(r, ['reset', '-q', `--${a.mode}`, hashOf(a.hash)]);
  },
  async tag(r, a) {
    const name = await newName(r, 'tags', a.name);
    return g(r, a.message ? ['tag', '-a', '-F', '-', name, hashOf(a.hash)] : ['tag', '--no-sign', name, hashOf(a.hash)], {}, a.message);
  },
  deleteTag: async (r, a) => g(r, ['tag', '-d', short(await existing(r, a.ref))]),
  async pushTag(r, a) {
    const remote = await mainRemote(r);
    if (!remote) return { need: 'remote' };
    return g(r, ['push', remote, await existing(r, a.ref)], NET);
  },
  stash: (r, a) => g(r, ['stash', 'push', '--include-untracked', ...(a.message ? ['-m', String(a.message)] : [])]),
  stashPop: (r, a) => g(r, ['stash', 'pop', stashId(a.id)]),
  stashDrop: (r, a) => g(r, ['stash', 'drop', stashId(a.id)]),
  /** side: 'mine' or 'theirs', as the person sees it. Git swaps the two during a rebase. */
  async resolve(r, a) {
    const swap = await pending(r) === 'rebase';
    const side = (a.side === 'mine') !== swap ? '--ours' : '--theirs';
    try { await files(r, ['checkout', side], a.files); } catch (e) {
      if (!/does not have (our|their) version/.test(e.message)) throw e;
      return files(r, ['rm', '-q'], a.files); // that side deleted the file
    }
    return files(r, ['add'], a.files);
  },
  async continue(r) {
    const op = await pending(r);
    if (!op) return null;
    if ((await status(r)).conflicts.length) throw new Error('Some files still have conflicts. Resolve them first.');
    return g(r, op === 'merge' ? ['commit', '--no-edit'] : [op, '--continue']);
  },
  async abort(r) {
    const op = await pending(r);
    return op && g(r, [op, '--abort']);
  },
};
function stashId(id) {
  if (!/^stash@\{\d+\}$/.test(id)) throw new Error('That stash no longer exists.');
  return id;
}

/**
 * Rewrite the latest commits. steps, oldest first: { hash, action, message }.
 * 'pick' keeps a commit, 'join' folds it into the one before it, 'drop' removes it.
 */
async function tidy(r, { steps }) {
  if (await pending(r)) throw new Error('Finish or stop the action that is waiting first.');
  const { tidyList } = require('./insights'); // loaded late: insights uses this file too
  if (!Array.isArray(steps) || !steps.length) throw new Error('There is nothing to tidy.');
  const oldest = (await g(r, ['rev-list', '--topo-order', '--max-count=1', `--skip=${steps.length - 1}`, 'HEAD'])).stdout.trim();
  const now = await tidyList(r, oldest);
  if (now.length !== steps.length || !now.every((c) => steps.some((s) => s.hash === c.hash))) throw new Error('The branch changed since you opened this. Close it and try again.');
  const dir = path.join((await g(r, ['rev-parse', '--absolute-git-dir'])).stdout.trim(), 'githats-tidy');
  const quoted = (f) => `'${path.join(dir, f).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`;
  const groups = [];
  const todo = [];
  for (const s of steps) {
    const was = now.find((c) => c.hash === s.hash).message;
    if (s.action === 'drop') groups.dropped = true;
    else if (s.action === 'join') {
      if (!groups.length) throw new Error('The first commit has nothing before it to join.');
      groups.at(-1).joined.push(s.hash);
      groups.at(-1).message += `\n\n${was}`;
    } else {
      const message = String(s.message ?? was).trim();
      if (!message) throw new Error('Every commit needs a message.');
      groups.push({ hash: s.hash, was, message, joined: [] });
    }
  }
  if (!groups.length) throw new Error('Keep at least one commit.');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  groups.forEach((x, i) => {
    todo.push(`pick ${x.hash}`, ...x.joined.map((h) => `fixup ${h}`));
    if (x.message === x.was) return;
    fs.writeFileSync(path.join(dir, String(i)), `${x.message}\n`);
    // Only the message changes here, so the project's own checks need not run again.
    todo.push(`exec git commit --amend -q --no-verify --allow-empty -F ${quoted(String(i))}`);
  });
  fs.writeFileSync(path.join(dir, 'todo'), `${todo.join('\n')}\n`);
  const settings = ['-c', 'rebase.updateRefs=false', '-c', 'rebase.autoSquash=false', '-c', 'rebase.missingCommitsCheck=ignore'];
  // --empty=keep: a commit that vanished would make the next message land on the wrong one.
  const onto = now[0].parents[0] || '--root';
  await g(r, [...settings, 'rebase', '-i', '--autostash', '--empty=keep', onto], { env: { GIT_SEQUENCE_EDITOR: `cp ${quoted('todo')}` } });
  fs.rmSync(dir, { recursive: true, force: true });
}

const busy = new Set();
/**
 * Run one action. Returns { ok }, { need } when the person has to choose
 * something, or { conflict } when Git stopped for them to resolve files.
 */
async function act(repo, name, args = {}) {
  if (!Object.hasOwn(ACTIONS, name)) throw new Error('Unknown action.');
  if (busy.has(repo)) throw new Error('Git is still working on the last action.');
  if (args.files && (!Array.isArray(args.files) || !args.files.length || args.files.some((f) => typeof f !== 'string'))) throw new Error('Choose a file first.');
  busy.add(repo);
  try {
    const r = await ACTIONS[name](repo, args);
    return r?.need ? { need: r.need } : { ok: true };
  } catch (e) {
    if (['merge', 'rebase', 'pull', 'cherryPick', 'revert', 'stashPop', 'continue', 'tidy'].includes(name)) {
      const { conflicts } = await status(repo).catch(() => ({ conflicts: [] }));
      if (conflicts.length && !/still have conflicts/.test(e.message)) return { conflict: conflicts.length };
    }
    throw new Error(explain(e.message));
  } finally { busy.delete(repo); }
}

module.exports = { g, files, READ, refs, existing, hashOf, isHash, between, open, init, read, search, commit, diff, act };
