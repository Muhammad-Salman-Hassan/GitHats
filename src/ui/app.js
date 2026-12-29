'use strict';
const $ = (s) => document.querySelector(s);
const main = $('main');
const modal = $('dialog');
const COLORS = ['teal', 'violet', 'amber', 'rose', 'blue', 'green'];
const PAGES = { accounts: 'Accounts', history: 'History', folders: 'Folders', repos: 'Repositories', settings: 'Settings' };

let state;
let system = {};
let page = 'accounts';
let scan = null; // null until the first check
let scanning = false;
let justSwitched = false; // plays the hat drop once

/** Build an element. Text always goes in as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

async function call(method, ...args) {
  const r = await window.githats.call(method, ...args);
  if (r.error) throw new Error(r.error);
  return r.value;
}

let toastTimer;
function toast(text, error) {
  const t = $('#toast');
  // An open dialog covers the page, so the message has to live inside it.
  (modal.open ? modal : document.body).append(t);
  t.textContent = text;
  t.className = error ? 'on error' : 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, error ? 7000 : 3000);
}

/** Button that disables itself while its action runs and reports failures. */
function button(text, action, cls = '', props = {}) {
  const b = h('button', { type: 'button', class: cls, ...props }, text);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await action(b); } catch (e) { toast(e.message, true); } finally { b.disabled = false; }
  });
  return b;
}

const byId = (id) => state.accounts.find((a) => a.id === id);
const title = (a) => a.label || a.login;
/** The account's picture, wearing its hat. */
function face(a) {
  const head = h('span', { class: 'head-shape' }, title(a)[0].toUpperCase());
  if (a.avatar) {
    const img = h('img', { src: a.avatar, alt: '' });
    img.addEventListener('error', () => img.remove());
    head.append(img);
  }
  return h('span', { class: `face c-${a.color}`, 'aria-hidden': 'true' }, head, hat(a.color));
}
const rail = () => h('div', { class: 'rail', 'aria-hidden': 'true' }, COLORS.map(hat));
const select = (value, onpick, label, extra) => {
  const s = h('select', { class: 'fit', 'aria-label': label }, extra && h('option', { value: '' }, extra),
    state.accounts.map((a) => h('option', { value: a.id }, title(a))));
  s.value = value || '';
  s.addEventListener('change', async () => {
    try { await onpick(s.value); } catch (e) { toast(e.message, true); }
    await refresh();
  });
  return s;
};

async function refresh() {
  state = await call('snapshot');
  if (page === 'history') loadHistory().catch((e) => toast(e.message, true));
  render();
}

function render() {
  const bad = scan ? scan.filter((r) => r.status === 'mismatch').length : 0;
  $('nav').replaceChildren(
    h('div', { class: 'brand' }, h('img', { src: '../../assets/icon.png', alt: '' }), 'GitHats', h('span', { class: 'version' }, system.version || '')),
    ...Object.entries(PAGES).map(([id, name]) => h('button', {
      type: 'button', 'data-page': id, title: name, 'aria-current': id === page ? 'page' : null,
      onclick: () => {
        page = id;
        render();
        main.scrollTop = 0;
        if (id === 'repos' && !scan) check();
        if (id === 'history') loadHistory().catch((e) => toast(e.message, true));
      },
    }, icon(id), h('span', { class: 'grow' }, name), id === 'repos' && bad ? h('span', { class: 'count', 'aria-label': `${bad} need attention` }, String(bad)) : null)),
    page !== 'accounts' && byId(state.defaultId) ? h('div', { class: 'wearing', title: `Now using ${title(byId(state.defaultId))}` }, hat(byId(state.defaultId).color),
      h('div', { class: 'grow' }, h('p', { class: 'small' }, 'Now using'), h('strong', { class: 'clip' }, title(byId(state.defaultId))))) : '',
  );
  const full = page === 'history' && showHistory();
  document.body.classList.toggle('full', full);
  if (full) return;
  // Keep the keyboard position when the page is drawn again.
  const focused = main.contains(document.activeElement) && document.activeElement.getAttribute('aria-label');
  main.replaceChildren(h('div', { class: 'page' }, [updateBanner(), views[page]()].flat().filter(Boolean)));
  if (focused) main.querySelector(`[aria-label="${CSS.escape(focused)}"]`)?.focus();
  justSwitched = false;
}

const header = (name, text, ...actions) => h('div', { class: 'head' },
  h('div', { class: 'grow' }, h('h1', {}, name), text && h('p', { class: 'soft' }, text)), h('div', { class: 'actions' }, actions));
const empty = (name, text, ...actions) => h('div', { class: 'empty' }, rail(), h('h2', {}, name), h('p', { class: 'soft' }, text), h('div', { class: 'bar' }, actions));

const views = {
  accounts() {
    if (system.git === null) {
      return empty('Git is not installed', 'GitHats changes which account Git uses, so it needs Git first. Install it, then reopen GitHats.',
        button('Get Git', () => call('open', 'git'), 'primary'));
    }
    const { accounts, current } = state;
    if (!accounts.length) {
      return [header('Accounts'), empty('Add your first account',
        'GitHub, GitLab and Bitbucket all work. Add each account you use. Then switch between them in one click, or give each folder its own account.',
        button('Add account', addAccount, 'primary'))];
    }
    const active = byId(state.defaultId);
    const drift = active && (current.email !== active.email || current.name !== active.name || current.login !== active.login);
    const others = accounts.filter((a) => a !== active);
    return [
      header('Accounts', null, button('Check sign-ins', () => checkSignIns(), 'quiet'), button('Add account', addAccount)),
      drift && h('div', { class: 'notice' }, h('p', { class: 'grow' },
        `Another program changed Git. It now commits as ${current.name || 'no name'} <${current.email || 'no email'}>.`),
      button(`Use ${title(active)} again`, () => switchTo(active))),
      active
        ? h('section', { class: `hero c-${active.color}${justSwitched ? ' drop' : ''}` }, face(active),
          h('div', { class: 'grow' }, h('p', { class: 'soft' }, 'You commit as'), h('p', { class: 'who clip' }, active.name),
            h('p', { class: 'clip' }, active.email), h('p', { class: 'soft clip' }, `${active.label ? `${active.label}, ` : ''}${active.host}/${active.login}`), signInLine(active)),
          accountButtons(active))
        : h('section', { class: 'hero none' }, h('div', { class: 'grow' }, h('p', { class: 'who' }, 'No account chosen'),
          h('p', { class: 'soft' }, current.email ? `Git is set to ${current.name || 'no name'} <${current.email}>. Switch to an account below to replace it.` : 'Switch to an account below to start using it.'))),
      others.length ? h('h2', {}, 'Switch to') : null,
      others.length ? h('div', { class: 'cards' }, others.map((a) => h('div', { class: 'row' }, face(a),
        h('div', { class: 'grow' }, h('strong', {}, title(a)), h('p', { class: 'soft small clip', title: a.email }, a.email),
          h('p', { class: 'soft small clip' }, `${a.host}/${a.login}`), signInLine(a)),
        accountButtons(a), button('Switch', () => switchTo(a), 'primary', { 'aria-label': `Switch to ${title(a)}` })))) : null,
      state.rules.length ? h('p', { class: 'soft small' }, `${state.rules.length === 1 ? 'One folder uses' : `${state.rules.length} folders use`} a set account whatever you choose here. See Folders.`) : null,
    ];
  },

  folders() {
    if (!state.accounts.length) return needAccount('Folders');
    const active = byId(state.defaultId);
    return [
      header('Folders', 'Every repository inside a folder uses the account you set here, with no switching.', button('Add folder', addFolder, 'primary')),
      h('div', { class: 'list' },
        [...state.rules].sort((a, b) => a.path.localeCompare(b.path)).map((r) => h('div', { class: 'row' }, hat(byId(r.accountId).color),
          h('span', { class: 'grow clip mono', title: r.path }, r.path),
          select(r.accountId, (id) => call('setRule', r.path, id), `Account for ${r.path}`),
          button('Remove', async () => { await call('removeRule', r.id); await refresh(); toast('Folder removed. It now uses the main account.'); }, 'quiet', { 'aria-label': `Remove ${r.path}` }))),
        h('div', { class: 'row' }, active && hat(active.color), h('span', { class: 'grow' }, state.rules.length ? 'Everywhere else' : 'All folders'),
          select(state.defaultId, (id) => call('switchTo', id), 'Account everywhere else', active ? null : 'Choose account'))),
      h('p', { class: 'soft small' }, 'A folder inside another folder can have its own account.'),
    ];
  },

  repos() {
    if (!state.accounts.length) return needAccount('Repositories');
    const roots = h('div', { class: 'bar' }, state.roots.map((r) => h('span', { class: 'tag' }, h('span', { class: 'mono clip' }, r),
      button('×', async () => { await call('removeRoot', r); await refresh(); await check(); }, 'quiet', { 'aria-label': `Stop checking ${r}` }))),
    button('Add folder to check', addRoot, state.roots.length ? 'quiet' : 'primary'));
    const top = header('Repositories', 'Who each project commits as, and what is still waiting to be saved or pushed.',
      button('Clone', cloneDialog, 'primary'), state.roots.length ? button(scanning ? 'Checking…' : 'Check again', check, '', { disabled: scanning }) : null);
    if (!state.roots.length) return [top, empty('Nothing to check yet', 'Choose the folder where you keep your projects. GitHats looks inside it for Git repositories.', roots)];
    if (!scan) return [top, roots, h('p', { class: 'soft' }, 'Looking for repositories…')];
    if (!scan.length) return [top, roots, h('p', { class: 'soft' }, 'No Git repositories found in these folders.')];
    const order = { mismatch: 0, unreadable: 1, note: 2, none: 3, ok: 4 };
    const list = [...scan].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
    const wrong = scan.filter((r) => r.status === 'mismatch');
    const fixable = wrong.filter((r) => r.fixable);
    return [top, roots,
      h('div', { class: 'bar' }, h('h2', { class: 'grow' }, wrong.length
        ? `${wrong.length} of ${scan.length} ${wrong.length === 1 ? 'uses' : 'use'} the wrong identity` : `All good. ${scan.length} checked, no wrong identities`),
      button('Check old commits', oldCommitsDialog, 'quiet'), fixable.length > 1 ? button(`Fix all ${fixable.length}`, () => fixAll(fixable), 'primary') : null),
      filterBar(), list.some(FILTERS[filter][1]) ? h('div', { class: 'list' }, list.filter(FILTERS[filter][1]).map(repoRow)) : h('p', { class: 'soft' }, 'Nothing here.'),
      h('p', { class: 'soft small' }, 'Commits to pull are counted from the last time you fetched.')];
  },

  settings() {
    const toggle = (text, help, on, set, disabled) => {
      const box = h('input', { type: 'checkbox', disabled });
      box.checked = on;
      box.addEventListener('change', async () => { try { await set(box.checked); } catch (e) { toast(e.message, true); } await loadSystem(); await refresh(); });
      return h('label', { class: 'check row' }, box, h('span', {}, text, help && h('span', { class: 'soft small' }, h('br'), help)));
    };
    const tray = system.platform === 'darwin' ? 'menu bar' : 'system tray';
    return [
      header('Settings'),
      h('div', { class: 'list' },
        toggle(`Keep running in the ${tray} when I close the window`, 'Lets you switch accounts from its icon.', state.settings.closeToTray, (v) => call('setSetting', 'closeToTray', v)),
        toggle('Start when I sign in to this computer', system.canOpenAtLogin ? null : 'Available in the installed app.', system.openAtLogin, (v) => call('setOpenAtLogin', v), !system.canOpenAtLogin)),
      h('div', { class: 'list' },
        toggle('Stop commits made as the wrong account', 'Checks every commit and push on this computer, and blocks it if the email does not match the folder. Projects with their own hook setup, such as Husky, are not covered.',
          state.settings.guard, async (v) => { await call('setSetting', 'guard', v); if (scan) check(); })),
      h('div', { class: 'list' }, updateRow(),
        update.mode === 'off' ? null : toggle('Update automatically', update.mode === 'notify' ? 'Tells you when a new version is out.' : 'Downloads new versions and installs them when you quit.', state.settings.autoUpdate, (v) => call('setSetting', 'autoUpdate', v))),
      h('div', { class: 'list' },
        info('Git', system.git || 'Not found'),
        info('Git Credential Manager', system.manager || 'Not found', !system.manager && button('Get it', () => call('open', 'manager'))),
        info('Git config file', system.configPath, button('Show backups', () => call('showBackups')))),
      h('div', { class: 'list' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('strong', {}, 'Remove GitHats from Git'),
        h('p', { class: 'soft small' }, 'Clears the active account and all folder rules from your Git config. Do this before uninstalling. Your account list stays.')),
      button('Remove…', confirmDetach, 'danger'))),
      h('p', { class: 'soft small' }, `Your sign-ins stay in Git's own credential store. GitHats keeps no passwords or tokens.`),
    ];
  },
};
const info = (name, value, action) => h('div', { class: 'row info' }, h('span', {}, name), h('span', { class: 'soft mono clip', title: value }, value), action);
const needAccount = (name) => [header(name), empty('Add an account first', 'You need at least one GitHub account here before you can assign it.', button('Add account', addAccount, 'primary'))];
const accountButtons = (a) => h('div', { class: 'actions' },
  button('SSH key', () => sshDialog(a.id), 'quiet', { 'aria-label': `SSH key for ${title(a)}` }),
  button('Edit', () => editDialog(a), 'quiet', { 'aria-label': `Edit ${title(a)}` }));

function repoRow(r) {
  const a = byId(r.accountId);
  const tone = { mismatch: 'bad', unreadable: 'warn', note: 'warn' }[r.status] || 'soft';
  const pinned = state.rules.find((x) => x.path.toLowerCase() === r.path.toLowerCase());
  return h('div', { class: 'row' },
    h('div', { class: 'grow' }, h('button', { type: 'button', class: 'link name', title: `See the history of ${r.path}`, onclick: () => openProject(r.path).catch((e) => toast(e.message, true)) }, r.name), h('span', { class: 'soft small' }, r.remote ? `  ${r.remote.slug}` : ''),
      r.issues.length ? r.issues.map((i) => h('p', { class: `small ${tone}` }, i)) : h('p', { class: 'soft small clip' }, r.identity?.email || 'No identity set'), workLine(r)),
    button('Folder', () => call('showRepo', r.path), 'quiet', { 'aria-label': `Open the folder of ${r.name}` }),
    r.fixable ? button('Fix', () => fixAll([r]), 'primary', { 'aria-label': `Fix ${r.name}` }) : null,
    a && hat(a.color),
    r.status === 'unreadable' ? null : select(pinned ? pinned.accountId : r.accountId, async (id) => {
      await call('setRule', r.path, id);
      toast(`${r.name} now uses ${title(byId(id))}.`);
      check();
    }, `Account for ${r.name}`, a ? null : 'Choose account'));
}

/* ---------- Actions ---------- */
async function switchTo(a) {
  await call('switchTo', a.id);
  justSwitched = true;
  await refresh();
  toast(`Switched to ${title(a)}.`);
  if (scan) check();
}

async function addFolder() {
  const folder = await call('pickFolder');
  if (!folder) return;
  const pick = h('select', {}, state.accounts.map((a) => h('option', { value: a.id }, title(a))));
  form('Set the account for this folder', [h('p', { class: 'mono key' }, folder), h('label', { class: 'field' }, 'Account', pick)], 'Save', async () => {
    await call('setRule', folder, pick.value);
    await refresh();
    toast('Folder saved.');
    if (scan) check();
  });
}

async function addRoot() {
  const folder = await call('pickFolder');
  if (!folder) return;
  await call('addRoot', folder);
  scan = null;
  await refresh();
  await check();
}

async function check() {
  if (scanning || !state.roots.length) return;
  scanning = true;
  if (page === 'repos') render();
  try { scan = await call('scan'); } catch (e) { toast(e.message, true); } finally { scanning = false; }
  render();
}

function fixAll(list) {
  form(list.length === 1 ? `Fix ${list[0].name}?` : `Fix ${list.length} repositories?`, [
    h('p', {}, 'This removes the name, email and GitHub username saved inside the repository, so it uses the account shown here.'),
    h('p', { class: 'soft' }, 'Past commits do not change. A copy of the old settings is kept in the .git folder as config.before-githats.'),
  ], 'Fix', async () => {
    const failed = [];
    for (const r of list) await call('fixRepo', r.path).catch((e) => failed.push(`${r.name}: ${e.message}`));
    check();
    toast(failed.length ? failed.join(' ') : list.length === 1 ? `${list[0].name} fixed.` : `${list.length} repositories fixed.`, failed.length > 0);
  });
}

/* ---------- Dialogs ---------- */
function show(name, ...content) {
  modal.replaceChildren(h('div', { class: 'stack' }, h('h1', {}, name), content));
  if (!modal.open) modal.showModal();
}
const stopWork = () => { call('cancelSignIn'); call('cancelClone'); };
const close = () => { stopWork(); document.body.append($('#toast')); modal.close(); };
const cancel = (text = 'Cancel') => button(text, close, 'quiet');

function form(name, content, submit, action, { danger, left } = {}) {
  const go = h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, submit);
  const problem = h('p', { class: 'bad', role: 'alert', hidden: true });
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    problem.hidden = true;
    try { await action(); close(); } catch (err) { problem.textContent = err.message; problem.hidden = false; } finally { go.disabled = false; }
  } }, content, problem, h('footer', {}, left && h('span', { class: 'left' }, left), cancel(), go));
  show(name, f);
}
const field = (name, input, help) => h('label', { class: 'field' }, name, input, help && h('span', { class: 'soft small' }, help));

let addHost = 'github.com';
async function addAccount() {
  const known = addHost === 'github.com' ? await call('importable') : [];
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Service' }, Object.entries(HOST_NAMES).map(([id, name]) => h('button', {
    type: 'button', 'aria-pressed': String(id === addHost), onclick: () => { addHost = id; addAccount(); } }, name)));
  show('Add an account', tabs,
    known.length ? [h('p', { class: 'soft' }, 'Already signed in on this computer:'),
      known.map((l) => button(h('strong', {}, l), async () => profileForm(await call('lookup', l)), 'choice'))] : null,
    addHost === 'github.com' && system.manager ? button([h('strong', {}, 'Sign in with your browser'), 'Best for most people. Opens GitHub to sign you in.'], () => browserSignIn(), 'choice') : null,
    button([h('strong', {}, 'Use an access token'), addHost === 'github.com' ? 'If your organisation gives you a personal access token.' : `Create one on ${HOST_NAMES[addHost]} and paste it here.`], () => tokenForm(addHost), 'choice'),
    button([h('strong', {}, 'Just enter a username'), 'If you only use SSH, or sign in some other way.'], () => loginForm(addHost), 'choice'),
    h('footer', {}, cancel()));
}

async function browserSignIn(login, id) {
  show('Finish signing in', h('p', {}, login ? `Sign in to GitHub as ${login} in your browser.` : 'Sign in to GitHub in your browser, then come back here.'),
    login ? null : h('p', { class: 'soft' }, 'If the browser opens with a different account, sign out of GitHub there or use a private window.'),
    h('footer', {}, button('Cancel', async () => { await call('cancelSignIn'); close(); }, 'quiet')));
  let r;
  try { r = await call('signIn', login); } catch (e) { close(); toast(e.message, true); return; }
  if (r.cancelled || !modal.open) return;
  if (login) { close(); toast(`Signed in as ${login}.`); if (id) checkSignIns([id]); return; }
  if (r.logins.length === 1) profileForm(await call('lookup', r.logins[0]));
  else if (r.logins.length) addAccount();
  else { close(); toast('That account is already in GitHats.', true); }
}

const TOKEN_HELP = {
  'github.com': 'It needs the repo permission.',
  'gitlab.com': 'It needs read_user, read_repository and write_repository.',
  'bitbucket.org': 'Create an API token with scopes for Bitbucket: read user, read repository and write repository.',
};
/** With `account`, signs an existing account in again. */
function tokenForm(host, account) {
  const input = h('input', { type: 'password', autocomplete: 'off', required: true, name: 'token' });
  const email = host === 'bitbucket.org' ? h('input', { type: 'email', required: true, value: account?.email || '', name: 'atlassian' }) : null;
  form(account ? `Sign in to ${title(account)}` : `Use a ${HOST_NAMES[host]} token`, [email && field('Atlassian account email', email),
    field('Access token', input, `${TOKEN_HELP[host]} GitHats checks it, then saves it in Git's own credential store.`),
    h('div', {}, button(`Create a token on ${HOST_NAMES[host]}`, () => call('open', 'tokens', host)))], 'Continue', async () => {
    const p = await call('saveToken', input.value, host, email?.value);
    if (!account) { setTimeout(() => profileForm(p)); return; }
    checkSignIns([account.id]);
    if (p.login.toLowerCase() !== account.login.toLowerCase()) throw new Error(`That token belongs to ${p.login}, not ${account.login}.`);
    toast(`Signed in as ${p.login}.`);
  });
}

function loginForm(host) {
  const input = h('input', { required: true, autofocus: true, spellcheck: 'false' });
  form('Enter a username', [field(`${HOST_NAMES[host]} username`, input)], 'Continue', async () => {
    const p = await call('lookup', input.value, host);
    setTimeout(() => profileForm(p));
  });
}

function profileFields(a) {
  const f = {
    label: h('input', { value: a.label || '', placeholder: 'Work, Personal, Client…', maxlength: 30, name: 'label' }),
    name: h('input', { value: a.name || '', required: true, name: 'name' }),
    email: h('input', { value: a.email || '', type: 'email', required: true, name: 'email' }),
  };
  const used = state.accounts.map((x) => x.color);
  const color = a.color || COLORS.find((c) => !used.includes(c)) || COLORS[0];
  const swatches = COLORS.map((c) => { const i = h('input', { type: 'radio', name: 'color', value: c, 'aria-label': HATS[c].name }); i.checked = c === color; return i; });
  return {
    view: [field('Label', f.label, 'Optional. Shown instead of the username.'), field('Name on commits', f.name),
      field('Email on commits', f.email, `Must be an email on this ${hostName(a)} account, or its commits will not link to you.`),
      h('div', {}, h('p', {}, h('strong', {}, 'Hat')), h('div', { class: 'hats', role: 'radiogroup', 'aria-label': 'Hat' }, swatches.map((i, n) => h('label', { title: HATS[COLORS[n]].name }, i, hat(COLORS[n])))))],
    read: () => ({ host: a.host, login: a.login, avatar: a.avatar, label: f.label.value, name: f.name.value, email: f.email.value, color: swatches.find((s) => s.checked).value }),
  };
}

function profileForm(profile) {
  const p = profileFields(profile);
  form(`Add ${profile.login}`, p.view, 'Add account', async () => {
    const id = await call('addAccount', p.read());
    await refresh();
    checkSignIns([id]);
    toast(`${profile.login} added.`);
  });
}

function editDialog(a) {
  const p = profileFields(a);
  form(`Edit ${title(a)}`, [p.view, h('div', {}, button(`Sign in to ${hostName(a)} again`, () => signInAgain(a)))], 'Save', async () => {
    await call('editAccount', a.id, p.read());
    await refresh();
    toast('Saved.');
    if (scan) check();
  }, { left: button('Remove…', () => removeDialog(a), 'quiet danger') });
}

function removeDialog(a) {
  const out = h('input', { type: 'checkbox' });
  const folders = state.rules.filter((r) => r.accountId === a.id).length;
  form(`Remove ${title(a)}?`, [
    h('p', {}, `GitHats will stop using this account${folders ? ` and remove its ${folders === 1 ? 'folder rule' : `${folders} folder rules`}` : ''}. Your ${hostName(a)} account and SSH key files are not deleted.`),
    system.manager ? h('label', { class: 'check' }, out, 'Also sign this account out of Git on this computer') : null,
  ], 'Remove account', async () => {
    try { await call('removeAccount', a.id, out.checked); } finally { await refresh(); }
    toast(`${title(a)} removed.`);
    if (scan) check();
  }, { danger: true });
}

function confirmDetach() {
  form('Remove GitHats from Git?', [h('p', {}, 'Git will have no active account until you set one, and all folder rules are deleted. Your account list, SSH keys and sign-ins stay.')], 'Remove from Git', async () => {
    await call('detach');
    await refresh();
    toast('GitHats settings removed from Git.');
  }, { danger: true });
}

function signToggle(a) {
  const box = h('input', { type: 'checkbox', name: 'sign' });
  box.checked = a.sign;
  box.addEventListener('change', async () => {
    try { await call('setSigning', a.id, box.checked); toast(box.checked ? 'New commits will be signed.' : 'Commits are no longer signed.'); } catch (e) { box.checked = !box.checked; toast(e.message, true); }
    await refresh();
  });
  return h('label', { class: 'check' }, box, h('span', {}, 'Show my commits as Verified', h('span', { class: 'soft small' }, h('br'),
    a.host === 'github.com' ? 'Signs them with this key. Add the same key to GitHub a second time, with the key type set to Signing Key.' : 'Signs them with this key. On GitLab, set the key usage to Authentication & Signing.')));
}

async function sshDialog(id) {
  const a = byId(id);
  const key = await call('sshInfo', id);
  const redo = async () => { await refresh(); if (scan) check(); await sshDialog(id); };
  if (!key.file) {
    show(`SSH key for ${title(a)}`,
      h('p', {}, 'You only need this if your repositories use addresses like git@github.com, or to sign your commits.'),
      button([h('strong', {}, 'Create a new key'), 'Made on this computer and saved in your .ssh folder, without a passphrase.'], async () => { await call('createSshKey', id); await redo(); }, 'choice'),
      button([h('strong', {}, 'Use a key I already have'), 'Pick the private key file. It must not be used by another account.'], async () => { if (await call('pickSshKey', id)) await redo(); }, 'choice'),
      h('footer', {}, cancel('Close')));
    return;
  }
  const result = h('p', { role: 'status' });
  show(`SSH key for ${title(a)}`,
    key.problem ? h('p', { class: 'bad' }, key.problem) : [
      h('p', {}, `Add this public key to ${hostName(a)} while signed in as ${a.login}. Then test it.`),
      h('p', { class: 'key mono' }, key.publicKey),
      h('div', { class: 'bar' }, button('Copy key', async () => { await call('copy', key.publicKey); toast('Public key copied.'); }, 'primary'),
        button(`Open ${hostName(a)}`, () => call('open', 'keys', a.host)),
        button('Test connection', async () => { result.className = 'soft'; result.textContent = `Connecting to ${hostName(a)}…`; const r = await call('testSsh', id); result.className = r.ok ? 'good' : 'bad'; result.textContent = r.message; }))],
    result, a.host === 'bitbucket.org' ? null : signToggle(a), h('p', { class: 'soft small mono clip', title: key.file }, key.file),
    h('footer', {}, h('span', { class: 'left' }, button('Stop using this key', async () => { await call('forgetSshKey', id); await redo(); toast('Key no longer used. The file was not deleted.'); }, 'quiet danger')), cancel('Close')));
}

async function loadSystem() { system = await call('system'); }

modal.addEventListener('cancel', () => { stopWork(); document.body.append($('#toast')); });
