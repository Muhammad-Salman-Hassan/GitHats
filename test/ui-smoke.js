'use strict';
// Drives the real app against a throwaway Git setup and saves screenshots to test/output.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app, BrowserWindow, dialog, nativeTheme } = require('electron');
const box = require('./sandbox')('[credential]\n\thelper =\n');

app.setPath('userData', path.join(box.root, 'electron'));
const out = path.join(__dirname, 'output');
fs.mkdirSync(out, { recursive: true });
const code = path.join(box.root, 'Work');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
for (const n of ['billing-api', 'website', 'old-prototype']) git('init', '-q', path.join(code, n));
git('-C', path.join(code, 'old-prototype'), 'config', 'user.email', 'someone@old.example');
git('-C', path.join(code, 'website'), 'remote', 'add', 'origin', 'git@github.com:acme/website.git');
git('-C', path.join(code, 'billing-api'), '-c', 'user.name=Sam Rivera', '-c', 'user.email=sam@home.example', 'commit', '-q', '--allow-empty', '-m', 'Start');
fs.writeFileSync(path.join(code, 'billing-api', 'draft.txt'), 'x');
// Send GitHub addresses to a local folder, so cloning needs no network.
const served = path.join(box.root, 'served');
git('clone', '-q', '--bare', path.join(code, 'billing-api'), path.join(served, 'octo-work-demo', 'tools.git'));
git('config', '--global', `url.${served.replace(/\\/g, '/')}/.insteadOf`, 'https://github.com/');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [code] });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let win;
const js = (s) => win.webContents.executeJavaScript(s);
async function until(what, test) {
  for (let i = 0; i < 300; i++) { if (await js(`Boolean(${test})`)) return; await wait(100); }
  throw new Error(`Timed out: ${what}. Page: ${await js('document.body.innerText')}`);
}
const sees = (text) => until(`text "${text}"`, `document.body.innerText.includes(${JSON.stringify(text)})`);
async function click(text, scope = 'body') {
  const find = `[...document.querySelectorAll('${scope} button')].find((b) => !b.disabled && (b.getAttribute('aria-label') || b.innerText).trim().startsWith(${JSON.stringify(text)}))`;
  await until(`button "${text}"`, find);
  await js(`${find}.click()`);
}
const shot = async (name) => {
  if (await js('(d => d.open && d.scrollWidth > d.clientWidth)(document.querySelector("dialog"))')) throw new Error(`Dialog scrolls sideways: ${name}`);
  await wait(250); fs.writeFileSync(path.join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG()); };
const closed = () => until('dialog to close', '!document.querySelector("dialog").open');
async function add(login, name, email, label) {
  await click('Add account', 'main');
  await click('Just enter a username', 'dialog');
  await until('username field', 'document.querySelector("dialog form input")');
  await js(`document.querySelector('dialog input').value = '${login}'`);
  await click('Continue', 'dialog');
  await until('profile form', 'document.querySelector("dialog [name=email]")');
  await js(`for (const [k, v] of Object.entries(${JSON.stringify({ name, email, label })})) document.querySelector('dialog [name=' + k + ']').value = v`);
  if (login === 'octo-work-demo') await shot('2-add');
  await click('Add account', 'dialog');
  await closed();
}

async function main() {
  // No network and no real accounts: both would make the result depend on this computer.
  const signin = require('../src/core/signin');
  signin.lookup = async (login, host) => ({ host, login, name: login, email: '', avatar: null });
  signin.signedIn = async () => [];
  signin.status = async (a) => (a.login === 'octo-work-demo' ? 'expired' : 'in');
  require('../src/main/main.js');
  await app.whenReady();
  while (!(win = BrowserWindow.getAllWindows()[0])) await wait(50);
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') errors.push(e.message); });
  nativeTheme.themeSource = 'light';
  await sees('Add your first account');
  await js('document.fonts.ready.then(() => 1)');
  if (!await js('[...document.fonts].every((f) => f.status === "loaded")')) throw new Error('Fonts did not load');
  await shot('1-empty');

  await add('octo-work-demo', 'Sam Rivera', 'sam@acme.example', 'Work');
  await add('octo-home-demo', 'Alexandria Montgomery', '000000000+alexandria-montgom@users.noreply.github.com', 'Personal');
  await click('Switch to Personal');
  await sees('Switched to Personal');
  if (git('config', '--global', 'user.email') !== '000000000+alexandria-montgom@users.noreply.github.com') throw new Error('Switch did not reach git');
  await shot('3-accounts');

  await click('Folders', 'nav');
  await click('Add folder', 'main');
  await click('Save', 'dialog');
  await closed();
  await sees('Everywhere else');
  if (git('-C', path.join(code, 'billing-api'), 'config', 'user.email') !== 'sam@acme.example') throw new Error('Folder rule did not reach git');
  await shot('4-folders');

  await click('Repositories', 'nav');
  await click('Add folder to check');
  await sees('1 of 3 uses the wrong identity');
  await shot('5-repos');
  await click('Unsaved work', 'main');
  await shot('5b-unsaved');
  await click('All 3', 'main');
  await click('Fix old-prototype');
  await click('Fix', 'dialog');
  await sees('no wrong identities');
  if (git('-C', path.join(code, 'old-prototype'), 'config', 'user.email') !== 'sam@acme.example') throw new Error('Fix did not reach git');

  await click('Check old commits');
  await sees('1 commit as sam@home.example');
  await shot('5c-old-commits');
  await click('Close', 'dialog');
  await click('Clone', 'main');
  await until('clone form', 'document.querySelector("dialog [name=address]")');
  await js('const i = document.querySelector("dialog [name=address]"); i.value = "https://github.com/octo-work-demo/tools"; i.dispatchEvent(new Event("input"))');
  if (!(await js('document.querySelector("dialog [name=account]").selectedOptions[0].text')).startsWith('Work')) throw new Error('Clone did not suggest the matching account');
  await shot('5d-clone');
  await click('Clone', 'dialog');
  await closed();
  if (git('-C', path.join(code, 'tools'), 'config', 'user.email') !== 'sam@acme.example') throw new Error('Clone used the wrong account');
  await click('Settings', 'nav');
  await js('[...document.querySelectorAll("main label")].find((l) => l.innerText.startsWith("Stop commits")).click()');
  for (let n = 0; !fs.readFileSync(box.config, 'utf8').includes('hooksPath'); n++) { if (n > 50) throw new Error('Guard did not reach git'); await wait(100); }
  await click('Accounts', 'nav');
  await click('Add account', 'main');
  await click('Bitbucket', 'dialog');
  await shot('6a-add-bitbucket');
  await click('Cancel', 'dialog');

  nativeTheme.themeSource = 'dark';
  await click('Accounts', 'nav');
  await click('SSH key for Work');
  await click('Create a new key', 'dialog');
  await sees('ssh-ed25519');
  await js('document.querySelector("dialog [name=sign]").click()');
  await sees('New commits will be signed');
  await shot('6-ssh-dark');
  await click('Close', 'dialog');
  await shot('7-accounts-dark');
  await click('Settings', 'nav');
  await sees('Remove GitHats from Git');
  await shot('8-settings-dark');
  win.setSize(720, 520);
  await click('Repositories', 'nav');
  await until('SSH warning to clear', '!document.body.innerText.includes("no SSH key set up")');
  if (await js('document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth')) throw new Error('Page scrolls sideways in a small window');
  await shot('9-small-dark');
  if (errors.length) throw new Error(`Console errors: ${errors.join(' | ')}`);
  console.log('UI check passed');
}
const finish = (codeNo) => { try { box.dispose(); } catch { /* Electron may still hold its cache */ } app.exit(codeNo); };
setTimeout(() => { console.error('UI check took too long'); finish(1); }, 60000);
main().then(() => finish(0), (e) => { console.error(e); finish(1); });
