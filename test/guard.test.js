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

const { spawnSync } = require('node:child_process');
const attempt = (r, ...a) => spawnSync('git', ['-C', r, ...a], { encoding: 'utf8' });
const commit = (r, ...more) => attempt(r, ...more, 'commit', '--allow-empty', '-m', 'x');
const hook = (r, name, body) => fs.writeFileSync(path.join(r, '.git', 'hooks', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

test('guard stops a commit with the wrong email, and lets the right one through', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  await app.switchTo(h);
  const r = repo('w', 'api');
  await app.setRule(path.join(box.root, 'w'), w);
  await app.setSetting('guard', true);
  assert.equal(commit(r).status, 0);
  const bad = commit(r, '-c', 'user.email=someone@else.test');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /someone@else\.test, but this folder uses me@work\.test/);
  assert.equal(attempt(r, '-c', 'user.email=someone@else.test', 'commit', '--no-verify', '--allow-empty', '-m', 'x').status, 0);
  await app.setSetting('guard', false);
  assert.equal(commit(r, '-c', 'user.email=someone@else.test').status, 0);
  assert.doesNotMatch(box.read(), /githats\]|hooksPath/i);
});

test("guard still runs the project's own hooks, with their input and exit code", async () => {
  const w = await app.addAccount(work);
  await app.switchTo(w);
  await app.setSetting('guard', true);
  const r = repo('r');
  hook(r, 'commit-msg', 'echo "ran $(cat "$1")" > hook.log; exit 0');
  assert.equal(commit(r).status, 0);
  assert.equal(fs.readFileSync(path.join(r, 'hook.log'), 'utf8').trim(), 'ran x');
  const origin = path.join(box.root, 'o.git');
  git('init', '-q', '--bare', origin);
  hook(r, 'pre-push', 'cat > push.log; echo "$@" >> push.log; exit 3');
  assert.notEqual(attempt(r, 'push', origin, 'HEAD').status, 0);
  assert.match(fs.readFileSync(path.join(r, 'push.log'), 'utf8'), /refs\/heads\/.*o\.git/s);
  hook(r, 'pre-commit', 'exit 7');
  assert.notEqual(commit(r).status, 0);
});

test('guard stops pushing commits made with my other account, not a colleague', async () => {
  const w = await app.addAccount(work);
  await app.addAccount(home);
  await app.switchTo(w);
  await app.setSetting('guard', true);
  const r = repo('r');
  const origin = path.join(box.root, 'o.git');
  git('init', '-q', '--bare', origin);
  const as = (email) => assert.equal(attempt(r, '-c', `user.email=${email}`, 'commit', '--no-verify', '--allow-empty', '-m', 'x').status, 0);
  as('colleague@work.test');
  assert.equal(attempt(r, 'push', origin, 'HEAD').status, 0);
  as(home.email.toUpperCase());
  const p = attempt(r, 'push', origin, 'HEAD');
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /ME@HOME\.TEST/);
});

test("guard keeps the user's own global hooks folder working", async () => {
  const mine = path.join(box.root, 'my hooks').replace(/\\/g, '/');
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, 'pre-commit'), '#!/bin/sh\necho mine > ran.log\n', { mode: 0o755 });
  git('config', '--file', box.config, 'core.hooksPath', mine);
  const w = await app.addAccount(work);
  await app.switchTo(w);
  await app.setSetting('guard', true);
  const r = repo('r');
  assert.equal(commit(r).status, 0);
  assert.ok(fs.existsSync(path.join(r, 'ran.log')));
  await app.detach();
  assert.equal(git('config', '--file', box.config, 'core.hooksPath'), mine);
});

test('signing: commits are signed, another account in a folder is not, and old settings return', async () => {
  fs.appendFileSync(box.config, '[user]\n\tsigningkey = ABC123\n');
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  await app.switchTo(w);
  await assert.rejects(app.setSigning(w, true), /SSH key first/);
  await app.createSshKey(w);
  await app.setSigning(w, true);
  await app.setRule(repo('h'), h);
  const signed = (r) => { assert.equal(commit(r).status, 0); return /gpgsig -----BEGIN SSH SIGNATURE/.test(git('-C', r, 'cat-file', 'commit', 'HEAD')); };
  assert.equal(signed(repo('r')), true);
  assert.equal(signed(path.join(box.root, 'h')), false);
  await app.forgetSshKey(w);
  assert.equal(git('config', '--file', box.config, 'user.signingkey'), 'ABC123');
  assert.doesNotMatch(box.read(), /gpgsign|format/);
});
