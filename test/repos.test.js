'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sandbox = require('./sandbox');
const { App } = require('../src/core/app');
const { parseRemote } = require('../src/core/hosts');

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

test('repository check finds and fixes a wrong identity', async () => {
  const w = await app.addAccount(work);
  await app.switchTo(w);
  const bad = repo('code', 'bad');
  repo('code', 'good');
  repo('code', 'node_modules', 'hidden');
  git('-C', bad, 'config', 'user.email', 'old@example.test');
  git('-C', bad, 'remote', 'add', 'origin', 'https://someone@github.com/acme/api.git');
  await app.addRoot(path.join(box.root, 'code'));
  const found = Object.fromEntries((await app.scan()).map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(found).sort(), ['bad', 'good']);
  assert.equal(found.good.status, 'ok');
  assert.equal(found.bad.status, 'mismatch');
  assert.equal(found.bad.issues.length, 2);
  const fixed = await app.fixRepo(bad);
  assert.equal(fixed.status, 'ok');
  assert.equal(get(bad, 'remote.origin.url'), 'https://github.com/acme/api.git');
  assert.ok(fs.existsSync(path.join(bad, '.git', 'config.before-githats')));
});

test('tokens in remote addresses are reported but never shown or changed', async () => {
  const w = await app.addAccount(work);
  await app.switchTo(w);
  const r = repo('code', 't');
  git('-C', r, 'remote', 'add', 'origin', 'https://someone:ghp_secretsecret@github.com/acme/api.git');
  await app.addRoot(path.join(box.root, 'code'));
  const result = await app.scan();
  assert.equal(result[0].status, 'note');
  assert.doesNotMatch(JSON.stringify(result), /ghp_/);
  await app.fixRepo(r);
  assert.match(get(r, 'remote.origin.url'), /ghp_/);
});

test('remote addresses are understood', () => {
  const gh = { host: 'github.com', user: null, secret: false };
  assert.deepEqual(parseRemote('git@github.com:a/b.git'), { ...gh, slug: 'a/b', ssh: true });
  assert.deepEqual(parseRemote('https://github.com/a/b/tree/main?x=1#y'), { ...gh, slug: 'a/b', ssh: false });
  assert.equal(parseRemote('ssh://git@ssh.github.com:443/a/b.git').slug, 'a/b');
  assert.equal(parseRemote('https://ghp_abc@github.com/a/b').secret, true);
  assert.equal(parseRemote('https://gitlab.com/group/sub/app/-/tree/main').slug, 'group/sub/app');
  assert.equal(parseRemote('git@bitbucket.org:team/app.git').host, 'bitbucket.org');
  for (const bad of ['https://github.com.evil.test/a/b', 'https://example.com/a/b', 'https://github.com/a', 'https://github.com/a/..', 'https://github.com/a/--upload-pack=x', 'ext::sh -c x']) {
    assert.equal(parseRemote(bad), null, bad);
  }
});

test('overview shows unsaved and unpushed work', async () => {
  const w = await app.addAccount(work);
  await app.switchTo(w);
  const origin = path.join(box.root, 'origin.git');
  git('init', '-q', '--bare', origin);
  const r = repo('code', 'app');
  await app.addRoot(path.join(box.root, 'code'));
  git('-C', r, 'commit', '-q', '--allow-empty', '-m', 'one');
  assert.equal((await app.scan())[0].work.unpublished, true);
  git('-C', r, 'push', '-q', '-u', origin, 'HEAD');
  git('-C', r, 'remote', 'add', 'origin', origin);
  git('-C', r, 'push', '-q', '-u', 'origin', 'HEAD');
  git('-C', r, 'commit', '-q', '--allow-empty', '-m', 'two');
  fs.writeFileSync(path.join(r, 'new.txt'), 'x');
  const { work: o } = (await app.scan())[0];
  assert.deepEqual([o.changes, o.ahead, o.behind, o.unpublished], [1, 1, 0, false]);
});

test('old commits: finds my other emails, and ignores colleagues', async () => {
  const w = await app.addAccount(work);
  await app.addAccount(home);
  await app.switchTo(w);
  const r = repo('code', 'app');
  const as = (name, email) => git('-C', r, '-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-q', '--allow-empty', '-m', 'x');
  as(work.name, work.email); as(home.name, home.email); as(home.name, home.email); as(work.name, 'laptop@old.test'); as('Colleague', 'they@work.test');
  await app.addRoot(path.join(box.root, 'code'));
  const { checked, repos } = await app.oldCommits();
  assert.equal(checked, 1);
  assert.deepEqual(repos[0].emails.map((e) => [e.email, e.count, Boolean(e.accountId)]), [[home.email, 2, true], ['laptop@old.test', 1, false]]);
});
