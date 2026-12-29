'use strict';
// Cloning, sign-in status, old commits and updates. Uses the helpers in app.js.
const HOST_NAMES = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'bitbucket.org': 'Bitbucket' };
const hostName = (a) => HOST_NAMES[a.host];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ---------- Sign-in status ---------- */
const signIns = {}; // account id -> 'checking' | 'in' | 'out' | 'expired' | 'saved' | 'unknown'
let signInsAt = 0;

async function checkSignIns(ids = state.accounts.map((a) => a.id)) {
  signInsAt = Date.now();
  for (const id of ids) signIns[id] = 'checking';
  render();
  await Promise.all(ids.map(async (id) => { signIns[id] = await call('signInStatus', id).catch(() => 'unknown'); }));
  render();
}
const signInAgain = (a) => (a.host === 'github.com' && system.manager ? browserSignIn(a.login, a.id) : tokenForm(a.host, a));

function signInLine(a) {
  const s = signIns[a.id];
  const usesSsh = s === 'out' && a.sshKey;
  const [tone, text] = usesSsh ? ['good', 'Uses its SSH key'] : {
    checking: ['soft', 'Checking sign-in…'], in: ['good', 'Signed in'], saved: ['good', 'Sign-in saved'],
    out: ['warn', 'Not signed in'], expired: ['bad', 'Sign-in no longer works'], unknown: ['soft', 'Could not check sign-in'],
  }[s] || ['soft', ''];
  if (!text) return null;
  return h('p', { class: `small signin ${tone}` }, text,
    (s === 'out' || s === 'expired') && !usesSsh ? button('Sign in', () => signInAgain(a), 'link', { 'aria-label': `Sign in to ${title(a)}` }) : null);
}

/* ---------- Clone ---------- */
let showProgress = null;
window.githats.onProgress((p) => showProgress?.(p));

function cloneDialog() {
  const address = h('input', { required: true, autofocus: true, spellcheck: 'false', placeholder: 'https://github.com/team/project', name: 'address' });
  const who = h('select', { name: 'account' }, state.accounts.map((a) => h('option', { value: a.id }, `${title(a)} (${hostName(a)})`)));
  who.value = state.defaultId || state.accounts[0].id;
  let picked = false;
  who.addEventListener('change', () => { picked = true; });
  // Suggest the account the address points to, until the person chooses one.
  address.addEventListener('input', () => {
    if (picked) return;
    const text = address.value.toLowerCase();
    const host = Object.keys(HOST_NAMES).find((x) => text.includes(x));
    const owner = /(?:[/:])([\w.-]+)\/[\w.-]+\/?$/.exec(text)?.[1];
    const fit = state.accounts.filter((a) => !host || a.host === host);
    const best = fit.find((a) => a.login.toLowerCase() === owner) || fit.find((a) => a.id === state.defaultId) || fit[0];
    if (best) who.value = best.id;
  });
  let folder = state.roots[0] || '';
  const where = h('span', { class: 'grow clip mono' }, folder || 'No folder chosen');
  const choose = button('Choose…', async () => { folder = await call('pickFolder') || folder; where.textContent = folder || 'No folder chosen'; });
  const progress = h('p', { role: 'status', class: 'soft' });
  form('Clone a project', [
    field('Project address', address, 'Copy it from GitHub, GitLab or Bitbucket.'),
    field('Account', who, 'The new folder keeps using this account.'),
    h('div', {}, h('p', {}, h('strong', {}, 'Save into')), h('div', { class: 'bar pick' }, where, choose)), progress,
  ], 'Clone', async () => {
    if (!folder) throw new Error('Choose a folder to save into.');
    progress.textContent = 'Connecting…';
    showProgress = (p) => { progress.textContent = `${p.step}, ${p.percent}%`; };
    let r;
    try { r = await call('clone', who.value, address.value, folder); } finally { showProgress = null; progress.textContent = ''; }
    if (r.cancelled) return;
    await refresh();
    toast(`Cloned to ${r.path}`);
    if (state.roots.length) check();
  });
}

/* ---------- Repositories ---------- */
let filter = 'all';
const unsaved = (r) => Boolean(r.work && (r.work.changes || r.work.ahead || r.work.unpublished || r.work.stashes));
const FILTERS = { all: ['All', () => true], fix: ['Wrong identity', (r) => r.status === 'mismatch'], work: ['Unsaved work', unsaved] };
const filterBar = () => h('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, Object.entries(FILTERS).map(([id, [name, test]]) => h('button', {
  type: 'button', 'aria-pressed': String(filter === id), onclick: () => { filter = id; render(); } }, `${name} ${scan.filter(test).length}`)));

function workLine(r) {
  const w = r.work;
  if (!w) return null;
  const parts = [w.changes && plural(w.changes, 'unsaved change'), w.unpublished ? 'branch not pushed yet' : w.ahead && `${plural(w.ahead, 'commit')} to push`,
    w.behind && `${plural(w.behind, 'commit')} to pull`, w.stashes && `${w.stashes} stashed`].filter(Boolean);
  return h('p', { class: 'small soft' }, h('span', { class: 'mono' }, w.branch), `: ${parts.join(', ') || 'nothing waiting'}`,
    state.settings.guard && !r.guarded ? '. Guard is off here, because this project has its own hook setup.' : '');
}

async function oldCommitsDialog() {
  show('Old commits', h('p', { class: 'soft' }, 'Reading the history of your repositories…'));
  const { checked, repos } = await call('oldCommits');
  if (!modal.open) return;
  if (!repos.length) {
    show('Old commits', h('p', {}, `No commits with the wrong email in ${plural(checked, 'repository', 'repositories')}.`), h('footer', {}, cancel('Close')));
    return;
  }
  const hosts = [...new Set(repos.map((r) => byId(r.accountId).host))];
  show('Old commits',
    h('p', {}, `${repos.length} of ${plural(checked, 'repository', 'repositories')} ${repos.length === 1 ? 'has' : 'have'} commits made with a different email of yours.`),
    h('div', { class: 'list scroll' }, repos.map((r) => h('div', { class: 'row' }, hat(byId(r.accountId).color), h('div', { class: 'grow' }, h('strong', { title: r.path }, r.name),
      r.emails.map((e) => h('p', { class: 'small' }, `${plural(e.count, 'commit')} as ${e.email}`,
        h('span', { class: 'soft' }, `, latest ${e.latest}. ${e.accountId ? `That is ${title(byId(e.accountId))}.` : 'Same name as you, so probably yours.'}`))))))),
    h('p', { class: 'soft small' }, 'GitHats does not change past commits, because that breaks projects you share. To have them count as yours, add the old email to the account that should own them.'),
    h('footer', {}, h('span', { class: 'left bar' }, hosts.map((x) => button(`${HOST_NAMES[x]} emails`, () => call('open', 'emails', x)))), cancel('Close')));
}

/* ---------- Updates ---------- */
let update = { mode: 'off', status: 'idle' };
async function loadUpdate() { update = await call('updateState'); }
window.githats.onUpdate(async () => { await loadUpdate(); if (state) render(); });

function updateBanner() {
  if (update.status === 'ready') return h('div', { class: 'notice calm' }, h('p', { class: 'grow' }, `GitHats ${update.version} is ready to install.`), button('Restart and update', () => call('installUpdate'), 'primary'));
  if (update.status === 'available') return h('div', { class: 'notice calm' }, h('p', { class: 'grow' }, `GitHats ${update.version} is out.`), update.page ? button('Download', () => call('open', 'release'), 'primary') : null);
  return null;
}
function updateRow() {
  const text = update.mode === 'off' ? 'This copy was not made for release, so it cannot update itself.' : {
    checking: 'Checking…', current: 'You have the latest version.', downloading: `Downloading ${update.version}, ${update.percent}%`,
    ready: `${update.version} is ready to install.`, available: `${update.version} is out.`, error: 'Could not check for updates.' }[update.status] || '';
  return h('div', { class: 'row' }, h('div', { class: 'grow' }, `GitHats ${system.version || ''}`, text && h('p', { class: 'soft small', role: 'status' }, text)),
    update.mode === 'off' ? null : button('Check for updates', () => call('checkUpdate'), '', { disabled: ['checking', 'downloading', 'ready'].includes(update.status) }));
}
