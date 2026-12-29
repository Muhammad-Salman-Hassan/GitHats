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

const lab = { host: 'gitlab.com', login: 'lab.user', name: 'Lab Person', email: 'me@lab.test', label: 'Lab' };
const bucket = { host: 'bitbucket.org', login: 'bucket_user', name: 'Bucket', email: 'me@bucket.test' };

test('each service keeps its own sign-in when you switch', async () => {
  const w = await app.addAccount(work);
  const l = await app.addAccount(lab);
  await app.switchTo(w);
  await app.switchTo(l);
  const r = repo('r');
  assert.equal(get(r, 'user.email'), lab.email);
  assert.equal(get(r, 'credential.https://gitlab.com.username'), lab.login);
  assert.equal(get(r, CRED), work.login);
  await app.removeAccount(l, false);
  assert.equal(get(r, 'credential.https://gitlab.com.username'), null);
  assert.equal(get(r, CRED), work.login);
});

test('the same username on two services is two accounts', async () => {
  await app.addAccount(work);
  await app.addAccount({ ...work, host: 'gitlab.com' });
  await assert.rejects(app.addAccount(work), /already/);
  await assert.rejects(app.addAccount({ ...work, host: 'evil.test' }), /does not support/);
});

test('Bitbucket uses the plain credential provider only while it is needed', async () => {
  const b = await app.addAccount(bucket);
  const key = 'credential.https://bitbucket.org.provider';
  const r = repo('r');
  assert.equal(get(r, key), null);
  await app.setRule(r, b);
  assert.equal(get(r, key), 'generic');
  await app.detach();
  assert.equal(get(r, key), null);
});

test('ssh keys of different services work side by side', async () => {
  const w = await app.addAccount(work);
  const l = await app.addAccount(lab);
  await app.createSshKey(w);
  await app.createSshKey(l);
  await app.switchTo(l);
  await app.switchTo(w);
  const conf = /ssh -F '(.*)'/.exec(get(repo('r'), 'core.sshCommand'))[1];
  const G = (h) => execFileSync('git', ['-c', `alias.g=!ssh -G -F '${conf}' ${h} 2>/dev/null`, 'g'], { encoding: 'utf8' });
  assert.match(G('github.com'), /githats_work-user/);
  assert.match(G('gitlab.com'), /githats_gitlab_lab\.user/);
  assert.doesNotMatch(G('gitlab.com'), /work-user/);
});

test('settings saved by version 0.2 still work', async () => {
  fs.mkdirSync(path.join(box.root, 'data dir'));
  fs.writeFileSync(path.join(box.root, 'data dir', 'state.json'), JSON.stringify({ accounts: [{ id: 'a1', color: 'teal', avatar: null, sshKey: null, ...work }],
    defaultId: 'a1', rules: [], roots: [], previousSshCommand: null, settings: { closeToTray: false } }));
  const old = new App();
  assert.equal(old.state.accounts[0].host, 'github.com');
  assert.deepEqual(old.state.settings, { closeToTray: false, guard: false, autoUpdate: true });
  await old.switchTo('a1');
  assert.equal(get(repo('r'), CRED), work.login);
});

test('clone uses the chosen account and keeps using it in the new folder', async () => {
  const w = await app.addAccount(work);
  const h = await app.addAccount(home);
  await app.switchTo(h);
  // Send github.com to a local folder, so the test needs no network.
  const served = path.join(box.root, 'served');
  git('clone', '-q', '--bare', repo('seed'), path.join(served, 'acme', 'api.git'));
  git('config', '--file', box.config, `url.${served.replace(/\\/g, '/')}/.insteadOf`, 'https://github.com/');
  const projects = path.join(box.root, 'projects');
  fs.mkdirSync(projects);
  const { path: dest } = await app.clone(w, 'https://github.com/acme/api/tree/main', projects);
  assert.equal(get(dest, 'user.email'), work.email);
  assert.equal(get(dest, 'remote.origin.url'), 'https://github.com/acme/api.git');
  assert.equal(app.state.rules.length, 1);
  await app.clone(h, 'acme/api', repo('second'));
  assert.equal(app.state.rules.length, 1);
  await assert.rejects(app.clone(w, 'acme/api', projects), /already a folder/);
  await assert.rejects(app.clone(w, 'https://gitlab.com/a/b', projects), /is on gitlab\.com/);
  await assert.rejects(app.clone(w, 'nonsense', projects), /Paste a/);
  await assert.rejects(app.clone(w, 'acme/missing', projects));
  assert.deepEqual(fs.readdirSync(projects), ['api']);
});
