'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sandbox = require('./sandbox');
const { App } = require('../src/core/app');

let box;
let app;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const get = (repo, key) => { try { return git('-C', repo, 'config', '--get', key); } catch { return null; } };
const repo = (...p) => { const d = path.join(box.root, ...p); fs.mkdirSync(d, { recursive: true }); git('init', '-q', d); return d; };
const work = { login: 'work-user', name: 'Work Person', email: 'me@work.test', label: 'Work' };
const home = { login: 'home-user', name: 'Home Person', email: 'me@home.test', label: 'Home' };
const CRED = 'credential.https://github.com.username';
const ORIGINAL = '[alias]\n\tst = status\n[credential]\n\thelper = manager\n[core]\n\tautocrlf = true\n';

beforeEach(() => { box = sandbox(ORIGINAL); app = new App(); });
afterEach(() => box.dispose());

const history = require('../src/core/history');
let r;
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(r, name)), { recursive: true }); fs.writeFileSync(path.join(r, name), text); };
const act = (name, args) => history.act(r, name, args);
const save = async (name, text, message) => { write(name, text); await act('stage', { files: [name] }); await act('commit', { message }); return git('-C', r, 'rev-parse', 'HEAD'); };
const subjects = async () => (await history.read(r)).commits.map((c) => c.subject);
beforeEach(async () => {
  await app.switchTo(await app.addAccount(work));
  r = path.join(box.root, 'proj');
  fs.mkdirSync(r);
  assert.equal((await history.open(r)).notRepo, true);
  await history.init(r);
  r = (await history.open(r)).path;
});

test('a new repository reads as empty, then stage, unstage and commit work', async () => {
  assert.deepEqual((await history.read(r)).commits, []);
  write('a [1].txt', 'one\n');
  write('b é.txt', 'two\n');
  await act('stage', { files: ['a [1].txt', 'b é.txt'] });
  await act('unstage', { files: ['b é.txt'] });
  let d = await history.read(r);
  assert.deepEqual([d.work.staged[0].path, d.work.unstaged[0].path], ['a [1].txt', 'b é.txt']);
  await assert.rejects(act('commit', { message: ' ' }), /Write a message/);
  await act('commit', { message: 'First\n\n# kept body' });
  d = await history.read(r);
  assert.deepEqual([d.commits[0].subject, d.commits[0].email, d.commits[0].parents], ['First', work.email, []]);
  const c = await history.commit(r, d.head);
  assert.equal(c.message, 'First\n\n# kept body');
  assert.deepEqual(c.files, [{ path: 'a [1].txt', from: undefined, type: 'new', add: 1, del: 0 }]);
  assert.match((await history.diff(r, d.head, c.files[0])).text, /\+one/);
  assert.match((await history.diff(r, 'unstaged', d.work.unstaged[0])).text, /\+two/);
});

test('branch, merge, rename detection and graph data', async () => {
  await save('a.txt', 'line\n'.repeat(20), 'one');
  await act('branch', { name: 'feature one' });
  git('-C', r, 'mv', 'a.txt', 'z.txt');
  await act('commit', { message: 'move' });
  await act('switch', { ref: 'refs/heads/main' });
  await save('b.txt', 'b', 'two');
  assert.deepEqual(await act('merge', { ref: 'refs/heads/feature-one' }), { ok: true });
  const d = await history.read(r);
  assert.equal(d.commits[0].parents.length, 2);
  assert.equal(d.work.branch, 'main');
  const files = (await history.commit(r, d.head)).files;
  assert.deepEqual([files[0].from, files[0].path, files[0].type], ['a.txt', 'z.txt', 'renamed']);
  assert.deepEqual(await act('deleteBranch', { ref: 'refs/heads/feature-one' }), { ok: true });
});

for (const [name, side, want] of [['merge', 'mine', 'main'], ['merge', 'theirs', 'side'], ['rebase', 'mine', 'main'], ['rebase', 'theirs', 'side']]) {
  test(`${name} conflict: keep ${side}, then continue`, async () => {
    await save('a.txt', 'base\n', 'base');
    await act('branch', { name: 'side' });
    await save('a.txt', 'side\n', 'side change');
    await act('switch', { ref: 'refs/heads/main' });
    await save('a.txt', 'main\n', 'main change');
    assert.deepEqual(await act(name, { ref: 'refs/heads/side' }), { conflict: 1 });
    const d = await history.read(r);
    assert.deepEqual([d.pending, d.work.conflicts[0].path], [name, 'a.txt']);
    await assert.rejects(act('continue'), /still have conflicts/);
    await act('resolve', { files: ['a.txt'], side });
    // Keeping the other side in a rebase leaves an empty commit, which Git drops.
    await act('continue');
    assert.equal((await history.read(r)).pending, null);
    assert.equal(fs.readFileSync(path.join(r, 'a.txt'), 'utf8').trim(), want);
  });
}

test('abort puts everything back', async () => {
  await save('a.txt', 'base\n', 'base');
  await act('branch', { name: 'side' });
  await save('a.txt', 'side\n', 'side');
  await act('switch', { ref: 'refs/heads/main' });
  const before = await save('a.txt', 'main\n', 'main');
  await act('rebase', { ref: 'refs/heads/side' });
  await act('abort');
  const d = await history.read(r);
  assert.deepEqual([d.head, d.pending, d.work.branch], [before, null, 'main']);
});

test('push, pull, a rejected push, and a safe replace', async () => {
  await save('a.txt', '1', 'one');
  assert.deepEqual(await act('push'), { need: 'remote' });
  await assert.rejects(act('addRemote', { url: 'ext::sh -c touch' }), /https/);
  const origin = path.join(box.root, 'o.git');
  git('init', '-q', '--bare', origin);
  git('-C', r, 'remote', 'add', 'origin', origin);
  assert.deepEqual(await act('push'), { ok: true });
  const other = path.join(box.root, 'other');
  git('clone', '-q', '-b', 'main', origin, other);
  git('-C', other, 'commit', '-q', '--allow-empty', '-m', 'theirs');
  git('-C', other, 'push', '-q');
  await save('b.txt', '2', 'mine');
  assert.deepEqual(await act('push'), { need: 'force' });
  await act('fetch');
  const main = (await history.read(r)).refs.find((x) => x.current);
  assert.deepEqual([main.ahead, main.behind], [1, 1]);
  assert.deepEqual(await act('pull'), { need: 'how' });
  assert.deepEqual(await act('pull', { how: 'rebase' }), { ok: true });
  assert.deepEqual((await subjects()).slice(0, 3), ['mine', 'theirs', 'one']);
  assert.deepEqual(await act('push'), { ok: true });
  await act('commit', { message: 'mine, better', amend: true });
  assert.deepEqual(await act('push'), { need: 'force' });
  assert.deepEqual(await act('push', { force: true }), { ok: true });
  assert.equal(git('-C', origin, 'log', '-1', '--format=%s', 'main'), 'mine, better');
  // Somebody pushes something we have not seen: replacing must be refused.
  git('-C', other, 'pull', '-q', '--rebase');
  git('-C', other, 'commit', '-q', '--allow-empty', '-m', 'unseen');
  git('-C', other, 'push', '-q');
  await act('commit', { message: 'again', amend: true });
  await assert.rejects(act('push', { force: true }), /stale|rejected/);
  assert.equal(git('-C', origin, 'log', '-1', '--format=%s', 'main'), 'unseen');
});

test('cherry-pick, revert, reset, tag, stash and discard', async () => {
  const one = await save('a.txt', '1\n', 'one');
  await act('branch', { name: 'side' });
  const extra = await save('x.txt', 'x', 'extra');
  await act('switch', { ref: 'refs/heads/main' });
  await act('cherryPick', { hash: extra });
  assert.ok(fs.existsSync(path.join(r, 'x.txt')));
  await act('revert', { hash: (await history.read(r)).head });
  assert.ok(!fs.existsSync(path.join(r, 'x.txt')));
  await act('reset', { hash: one, mode: 'hard' });
  assert.equal((await history.read(r)).head, one);
  await act('tag', { hash: one, name: 'v1', message: 'First version' });
  assert.equal((await history.read(r)).refs.find((x) => x.kind === 'tags').hash, one);
  write('a.txt', 'edited\n');
  write('new.txt', 'n');
  await act('stash', { message: 'later' });
  let d = await history.read(r);
  assert.equal(d.work.unstaged.length, 0);
  assert.match(d.stashes[0].text, /later/);
  await act('stashPop', { id: d.stashes[0].id });
  await act('discard', { files: ['a.txt'] });
  d = await history.read(r);
  assert.deepEqual(d.work.unstaged.map((f) => f.path), ['new.txt']);
  assert.deepEqual(await act('deleteBranch', { ref: 'refs/heads/side' }), { need: 'force' });
  await assert.rejects(act('branch', { name: '-x' }), /cannot be used/);
  await assert.rejects(act('merge', { ref: '--upload-pack=x' }), /no longer exists/);
  await assert.rejects(act('switch', { hash: 'HEAD' }), /not found/);
});

test('search finds messages, authors and hashes', async () => {
  const one = await save('a.txt', '1', 'Fix (login) bug');
  await save('a.txt', '2', 'Other');
  const hits = async (q) => (await history.search(r, q)).map((c) => c.subject);
  assert.deepEqual(await hits('(LOGIN)'), ['Fix (login) bug']);
  assert.equal((await hits('work person')).length, 2);
  assert.deepEqual(await hits(one.slice(0, 8)), ['Fix (login) bug']);
  assert.deepEqual(await hits('nothing like it'), []);
});
