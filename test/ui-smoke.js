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

  // History: a project with branches, a merge, a tag and uncommitted work.
  const demo = path.join(box.root, 'shop');
  git('init', '-q', '-b', 'main', demo);
  const as = { w: ['Sam Rivera', 'sam@acme.example'], p: ['Alexandria Montgomery', '000000000+alexandria-montgom@users.noreply.github.com'], c: ['Jordan Lee', 'jordan@acme.example'] };
  let day = 0;
  const save = (who, file, message) => {
    fs.appendFileSync(path.join(demo, file), `${message}\n`);
    git('-C', demo, 'add', '-A');
    const date = new Date(Date.UTC(2026, 10, 1, 9) + 86400000 * day++).toISOString();
    execFileSync('git', ['-C', demo, '-c', `user.name=${as[who][0]}`, '-c', `user.email=${as[who][1]}`, 'commit', '-q', '--no-verify', '-m', message], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  };
  const merge = (b, message) => git('-C', demo, 'merge', '-q', '--no-ff', '--no-verify', '-m', message, b);
  save('w', 'index.html', 'Start the shop page'); save('c', 'cart.js', 'Add an empty cart');
  git('-C', demo, 'switch', '-q', '-c', 'feature/checkout');
  save('w', 'checkout.js', 'Add the checkout form'); save('w', 'checkout.js', 'Check card details before sending');
  git('-C', demo, 'switch', '-q', 'main');
  save('c', 'cart.js', 'Show the total in the cart');
  git('-C', demo, 'switch', '-q', '-c', 'fix/prices');
  save('p', 'prices.js', 'Round prices to two decimals');
  git('-C', demo, 'switch', '-q', 'main');
  merge('feature/checkout', 'Merge the checkout form');
  git('-C', demo, 'tag', 'v1.0');
  save('c', 'index.html', 'Add a banner');
  merge('fix/prices', 'Merge the price fix');
  git('-C', demo, 'switch', '-q', '-c', 'feature/search', 'v1.0');
  save('w', 'search.js', 'Start the search box');
  git('-C', demo, 'switch', '-q', 'main');
  fs.appendFileSync(path.join(demo, 'cart.js'), 'const coupons = [];\n');
  fs.writeFileSync(path.join(demo, 'notes.md'), 'todo');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [demo] });
  await click('History', 'nav');
  await shot('10-history-start');
  await click('Open folder', 'main');
  await sees('2 changes not committed');
  await shot('11-history-work');
  await js('[...document.querySelectorAll(".commit")].find((c) => c.innerText.includes("Merge the price fix")).click()');
  await sees('Merge of');
  await shot('12-history-commit');
  await js('[...document.querySelectorAll(".commit")].find((c) => c.innerText.includes("Round prices")).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 420, clientY: 300 }))');
  await sees('New branch here');
  await shot('13-history-menu');
  await js('document.querySelector(".menu").hidePopover()');
  await js('document.querySelector(".commit.work").click()');
  await click('cart.js', '.h-detail');
  await sees('const coupons');
  await shot('14-diff');
  await click('Close', 'dialog');
  await js('document.querySelector(".h-detail textarea").value = "Add coupons"');
  await click('Add cart.js to the commit', 'main');
  await sees('Ready to commit 1');
  if (await js('document.querySelector(".h-detail textarea").value') !== 'Add coupons') throw new Error('The commit message was lost');
  await js('[...document.querySelectorAll(".h-detail button")].find((b) => b.innerText === "Commit").click()');
  await sees('1 change not committed');
  if (git('-C', demo, 'log', '-1', '--format=%s %ae') !== 'Add coupons 000000000+alexandria-montgom@users.noreply.github.com') throw new Error('Commit went wrong');
  await js('const s = document.querySelector("[type=search]"); s.value = "checkout"; s.dispatchEvent(new Event("input"))');
  await until('search results', 'document.querySelectorAll(".commit").length === 2');
  await js('const t = document.querySelector("[type=search]"); t.value = ""; t.dispatchEvent(new Event("input"))');
  await until('the graph to come back', 'document.querySelector(".graph")');
  await click('Settings', 'nav');
  await click('History', 'nav');
  await sees('1 change not committed');

  nativeTheme.themeSource = 'dark';
  await shot('15-history-dark');
  win.setSize(900, 640);
  await shot('16-history-small');
  if (await js('document.querySelector(".history").scrollWidth > document.querySelector(".history").clientWidth')) throw new Error('History scrolls sideways');
  win.setSize(1240, 800);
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
setTimeout(() => { console.error('UI check took too long'); finish(1); }, 90000);
main().then(() => finish(0), (e) => { console.error(e); finish(1); });
