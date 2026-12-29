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

test('adding an account does not touch git until you switch', async () => {
  await app.addAccount(work);
  assert.equal(box.read(), ORIGINAL);
});

test('switching sets name, email and sign-in, and keeps other settings', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  await app.switchTo(w);
  await app.switchTo(h);
  const r = repo('r');
  assert.deepEqual([get(r, 'user.name'), get(r, 'user.email'), get(r, CRED)], [home.name, home.email, home.login]);
  assert.equal(get(r, 'alias.st'), 'status');
  assert.equal(get(r, 'credential.helper'), 'manager');
});

test('folder rules win over the default, even when the default is set afterwards', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  const inside = repo('My Work', 'api');
  const outside = repo('other');
  await app.setRule(path.join(box.root, 'My Work'), w);
  await app.switchTo(h);
  assert.equal(get(inside, 'user.email'), work.email);
  assert.equal(get(inside, CRED), work.login);
  assert.equal(get(outside, 'user.email'), home.email);
});

test('a folder inside another folder can use a different account', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  const r = repo('a', 'b', 'c');
  await app.setRule(path.join(box.root, 'a', 'b'), h);
  await app.setRule(path.join(box.root, 'a'), w);
  assert.equal(get(r, 'user.email'), home.email);
  assert.equal(get(repo('a', 'x'), 'user.email'), work.email);
});

test('folders with brackets in their name work', async () => {
  const w = await app.addAccount(work);
  const r = repo('client [old]', 'site');
  await app.setRule(path.join(box.root, 'client [old]'), w);
  assert.equal(get(r, 'user.email'), work.email);
});

test('editing an account updates its folders; removing it cleans up', async () => {
  const w = await app.addAccount(work);
  const r = repo('w', 'api');
  await app.setRule(path.join(box.root, 'w'), w);
  await app.switchTo(w);
  await app.editAccount(w, { ...work, email: 'new@work.test' });
  assert.equal(get(r, 'user.email'), 'new@work.test');
  await app.removeAccount(w, false);
  assert.equal(get(r, 'user.email'), null);
  assert.doesNotMatch(box.read(), /includeIf|\[user\]/i);
});
