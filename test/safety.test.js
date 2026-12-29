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

test('detach restores every setting that was there before', async () => {
  const w = await app.addAccount(work);
  await app.setRule(repo('w'), w);
  await app.switchTo(w);
  await app.createSshKey(w);
  await app.detach();
  assert.equal(git('config', '--file', box.config, '--list'), 'alias.st=status\ncredential.helper=manager\ncore.autocrlf=true');
});

test("the user's own includes and ssh command survive", async () => {
  fs.appendFileSync(box.config, '\tsshCommand = ssh -v\n[includeIf "gitdir:/mine/"]\n\tpath = /mine/config\n');
  const w = await app.addAccount(work);
  await app.createSshKey(w);
  await app.switchTo(w);
  await app.setRule(repo('w'), w);
  assert.match(git('config', '--file', box.config, 'core.sshCommand'), /ssh -F/);
  await app.detach();
  assert.equal(git('config', '--file', box.config, 'core.sshCommand'), 'ssh -v');
  assert.match(box.read(), /gitdir:\/mine\//);
});

test('ssh: key is used only for github.com, and an account without a key resets it', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  await app.createSshKey(w);
  await app.switchTo(w);
  const inside = repo('h', 'x');
  await app.setRule(path.join(box.root, 'h'), h);
  assert.equal(get(inside, 'core.sshCommand'), 'ssh');
  assert.match((await app.sshInfo(w)).publicKey, /^ssh-ed25519 /);
  const conf = /ssh -F '(.*)'/.exec(git('config', '--file', box.config, 'core.sshCommand'))[1];
  // Ask the same ssh git uses how it reads our file.
  const G = (host) => execFileSync('git', ['-c', `alias.g=!ssh -G -F '${conf}' ${host}`, 'g'], { encoding: 'utf8' });
  assert.match(G('github.com'), /identityfile .*githats_work-user/);
  assert.match(G('github.com'), /identitiesonly yes/);
  assert.doesNotMatch(G('gitlab.com'), /githats_work-user/);
});

test('a failed change leaves git and the saved state alone', async () => {
  const w = await app.addAccount(work);
  await app.switchTo(w);
  const before = box.read();
  await assert.rejects(app.editAccount(w, { email: 'nope' }), /valid email/);
  await assert.rejects(app.setRule(path.join(box.root, 'missing'), w), /does not exist/);
  assert.equal(box.read(), before);
  assert.equal(new App().state.accounts[0].email, work.email);
});

test('the first backup is the original file, and it is never pruned', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  const dir = path.join(box.root, 'data dir', 'backups');
  await app.switchTo(w);
  const [first] = fs.readdirSync(dir);
  // Fill up to the limit with later-dated copies, then make two more real changes.
  for (let i = 10; i < 29; i++) fs.writeFileSync(path.join(dir, `gitconfig-2999-01-${i}`), String(i));
  await app.switchTo(h);
  await app.switchTo(w);
  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, 20);
  assert.equal(files[0], first);
  assert.equal(fs.readFileSync(path.join(dir, first), 'utf8'), ORIGINAL);
});
