'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { git } = require('./run');
const { slash, globalConfigPath } = require('./paths');
const store = require('./store');
const gitconfig = require('./gitconfig');
const signin = require('./signin');
const { host } = require('./hosts');
const { clone } = require('./clone');
const ssh = require('./ssh');
const repos = require('./repos');
const history = require('./history');

const COLORS = ['teal', 'violet', 'amber', 'rose', 'blue', 'green'];

function cleanAccount(input) {
  const one = (v, max) => String(v ?? '').trim().slice(0, max);
  const a = { host: input.host || 'github.com', login: one(input.login, 255), name: one(input.name, 100), email: one(input.email, 200), label: one(input.label, 30) };
  if (!host(a.host).login.test(a.login)) throw new Error(`Enter a valid ${host(a.host).name} username.`);
  if (!a.name || /[\r\n<>\0]/.test(a.name)) throw new Error('Enter the name to show on commits.');
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(a.email)) throw new Error('Enter a valid email address.');
  if (COLORS.includes(input.color)) a.color = input.color;
  if (/^https:\/\/(avatars\.githubusercontent\.com|gitlab\.com|secure\.gravatar\.com)\//.test(input.avatar || '')) a.avatar = input.avatar;
  return a;
}

/** Everything the window and the tray can do. Changes run one at a time. */
class App {
  constructor() {
    this.state = store.load();
    this.queue = Promise.resolve();
    this.login = null;
  }

  change(edit) {
    const job = this.queue.then(async () => {
      const next = structuredClone(this.state);
      const result = await edit(next);
      await gitconfig.apply(next, this.state);
      store.save(next);
      this.state = next;
      return result;
    });
    this.queue = job.catch(() => {});
    return job;
  }

  /** Save something that does not affect Git. */
  note(edit) {
    const job = this.queue.then(() => {
      const next = structuredClone(this.state);
      edit(next);
      store.save(next);
      this.state = next;
    });
    this.queue = job.catch(() => {});
    return job;
  }

  need(state, id) {
    const a = state.accounts.find((x) => x.id === id);
    if (!a) throw new Error('That account no longer exists.');
    return a;
  }

  async snapshot() {
    const def = this.state.accounts.find((a) => a.id === this.state.defaultId);
    return { ...this.state, current: await gitconfig.current(def?.host) };
  }

  async system() {
    const version = await git(['--version']).then((r) => r.stdout.trim().replace(/^git version /, ''), () => null);
    return { git: version, manager: version && await signin.managerVersion(), configPath: globalConfigPath() };
  }

  /* Accounts */
  async importable() {
    const known = this.githubLogins();
    return (await signin.signedIn()).filter((l) => !known.includes(l.toLowerCase()));
  }

  githubLogins() { return this.state.accounts.filter((a) => a.host === 'github.com').map((a) => a.login.toLowerCase()); }

  lookup(login, service) { return signin.lookup(String(login).trim(), service); }
  signInStatus(id) { return signin.status(this.need(this.state, id)); }

  async signIn(login) {
    this.login?.abort();
    const ctl = new AbortController();
    this.login = ctl;
    try {
      const { added, all } = await signin.signIn({ login, signal: ctl.signal });
      const known = this.githubLogins();
      const fresh = (added.length ? added : all).filter((l) => !known.includes(l.toLowerCase()));
      return { logins: fresh };
    } catch (e) {
      if (e.name === 'AbortError') return { cancelled: true };
      throw e;
    } finally {
      if (this.login === ctl) this.login = null;
    }
  }

  cancelSignIn() { this.login?.abort(); }
  saveToken(token, service, email) { return signin.saveToken(String(token).trim(), service, String(email || '').trim()); }

  addAccount(input) {
    return this.change((s) => {
      const a = cleanAccount(input);
      if (s.accounts.some((x) => x.host === a.host && x.login.toLowerCase() === a.login.toLowerCase())) throw new Error(`${a.login} is already in GitHats.`);
      const used = s.accounts.map((x) => x.color);
      a.color = a.color || COLORS.find((c) => !used.includes(c)) || COLORS[s.accounts.length % COLORS.length];
      s.accounts.push({ id: randomUUID(), avatar: null, sshKey: null, sign: false, ...a });
      return s.accounts.at(-1).id;
    });
  }

  editAccount(id, input) {
    return this.change((s) => {
      const a = this.need(s, id);
      Object.assign(a, cleanAccount({ ...a, ...input, login: a.login, host: a.host }));
    });
  }

  async removeAccount(id, signOut) {
    const { login, host: service } = this.need(this.state, id);
    await this.change((s) => {
      s.accounts = s.accounts.filter((a) => a.id !== id);
      s.rules = s.rules.filter((r) => r.accountId !== id);
      if (s.defaultId === id) s.defaultId = null;
      for (const h of Object.keys(s.hostDefaults)) if (s.hostDefaults[h] === id) delete s.hostDefaults[h];
    });
    if (signOut) await signin.signOut(login, service);
  }

  switchTo(id) {
    return this.change((s) => {
      const a = this.need(s, id);
      s.defaultId = a.id;
      s.hostDefaults[a.host] = a.id;
    });
  }

  /* Folder rules */
  setRule(folder, accountId) {
    return this.change((s) => {
      this.need(s, accountId);
      const full = path.resolve(String(folder));
      if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Error('That folder does not exist.');
      if (path.parse(full).root === full) throw new Error('Choose a folder, not a whole drive.');
      const same = s.rules.find((r) => slash(r.path).toLowerCase() === slash(full).toLowerCase());
      if (same) same.accountId = accountId;
      else s.rules.push({ id: randomUUID(), path: full, accountId });
    });
  }

  removeRule(id) {
    return this.change((s) => { s.rules = s.rules.filter((r) => r.id !== id); });
  }

  /* SSH */
  async sshInfo(id) {
    const a = this.need(this.state, id);
    if (!a.sshKey) return { file: null };
    try {
      return { file: a.sshKey, publicKey: ssh.publicKey(a.sshKey) };
    } catch (e) {
      return { file: a.sshKey, problem: e.message };
    }
  }

  createSshKey(id) {
    return this.change(async (s) => {
      const a = this.need(s, id);
      a.sshKey = await ssh.createKey(a);
    });
  }

  useSshKey(id, file) {
    return this.change((s) => {
      const key = String(file).replace(/\.pub$/, '');
      if (!fs.existsSync(key)) throw new Error('The private key file was not found.');
      ssh.publicKey(key);
      this.need(s, id).sshKey = key;
    });
  }

  forgetSshKey(id) {
    return this.change((s) => { Object.assign(this.need(s, id), { sshKey: null, sign: false }); });
  }

  /** Sign commits with the account's SSH key, so they show as Verified. */
  setSigning(id, on) {
    return this.change((s) => {
      const a = this.need(s, id);
      if (on && !a.sshKey) throw new Error('Set up an SSH key first.');
      a.sign = Boolean(on);
    });
  }

  testSsh(id) { return ssh.test(this.need(this.state, id)); }

  /* Repositories */
  addRoot(folder) {
    return this.change((s) => {
      const full = path.resolve(String(folder));
      if (!s.roots.includes(full)) s.roots.push(full);
    });
  }

  removeRoot(folder) {
    return this.change((s) => { s.roots = s.roots.filter((r) => r !== folder); });
  }

  /** Clone as an account, and make sure the new folder keeps using it. */
  async clone(accountId, address, parent, onProgress) {
    const account = this.need(this.state, accountId);
    if (this.cloning) throw new Error('Another project is still being cloned.');
    const ctl = new AbortController();
    this.cloning = ctl;
    try {
      const r = await clone(account, address, parent, { onProgress, signal: ctl.signal });
      if (r.path && repos.expectedAccount(this.state, r.path)?.id !== accountId) await this.setRule(r.path, accountId);
      return r;
    } finally { this.cloning = null; }
  }

  cancelClone() { this.cloning?.abort(); }
  oldCommits() { return repos.oldCommits(this.state); }
  scan() { return repos.scan(this.state); }
  fixRepo(repo) { return repos.fix(this.state, String(repo)); }

  /* History */
  async openProject(folder) {
    const r = await history.open(folder);
    if (!r.notRepo) await this.note((s) => { s.projects = [r.path, ...s.projects.filter((p) => p !== r.path)].slice(0, 15); });
    return r;
  }

  forgetProject(folder) { return this.note((s) => { s.projects = s.projects.filter((p) => p !== folder); }); }

  /* Settings */
  setSetting(key, value) {
    if (!['closeToTray', 'guard', 'autoUpdate'].includes(key)) throw new Error('Unknown setting.');
    return this.change((s) => { s.settings[key] = Boolean(value); });
  }

  /** Take every GitHats setting back out of git. Accounts stay in the list. */
  detach() {
    return this.change((s) => {
      s.rules = [];
      s.defaultId = null;
      s.hostDefaults = {};
      s.settings.guard = false;
    });
  }
}

module.exports = { App, COLORS };
