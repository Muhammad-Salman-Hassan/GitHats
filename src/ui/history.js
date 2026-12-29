'use strict';
// The History page: commit graph, branches, changes and Git actions.
// It keeps its own elements, so a half-written commit message survives redraws.
const ROW = 30;
const LANE = 14;
const MAX_LANES = 14;
const PAGE_SIZE = 200;
const H = { view: 'graph', repo: null, data: null, limit: PAGE_SIZE, selected: null, results: null, query: '', busy: null, signature: '', filesOpen: new Set() };
const ui = {
  bar: h('div', { class: 'h-bar' }), alert: h('div', { class: 'h-alert' }), side: h('aside', { class: 'h-side', 'aria-label': 'Branches' }),
  list: h('div', { class: 'h-list', role: 'listbox', 'aria-label': 'Commits', tabindex: 0 }), detail: h('section', { class: 'h-detail', 'aria-label': 'Details' }),
  message: h('textarea', { rows: 3, placeholder: 'What did you change?', 'aria-label': 'Commit message' }), amend: h('input', { type: 'checkbox' }),
};
const search = h('input', { type: 'search', placeholder: 'Search commits', 'aria-label': 'Search commits by message, author or ID' });
const menuBox = h('div', { class: 'menu', popover: 'auto', role: 'menu' });
const historyRoot = h('div', { class: 'history' });

const when = (iso) => {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString();
  return day ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
};
const accountOf = (email) => state.accounts.find((a) => a.email.toLowerCase() === (email || '').toLowerCase());
const branchNow = () => H.data.refs.find((r) => r.current);
const changeCount = () => { const w = H.data.work; return w.staged.length + w.unstaged.length + w.conflicts.length; };

/* ---------- Opening ---------- */
async function openProject(folder) {
  const r = await call('openProject', folder);
  if (r.notRepo) {
    form('Start tracking this folder?', [h('p', { class: 'key mono' }, r.path),
      h('p', {}, 'It is not a Git repository yet. GitHats can make it one, so you can commit it and push it to an empty project online. Your files are not changed.')],
    'Start', async () => { await call('initProject', r.path); setTimeout(() => openProject(r.path).catch((e) => toast(e.message, true))); });
    return;
  }
  Object.assign(H, { repo: r.path, data: null, limit: PAGE_SIZE, selected: null, results: null, query: '', signature: '' });
  search.value = '';
  ui.message.value = '';
  ui.amend.checked = false;
  page = 'history';
  await refresh();
  await loadHistory(true);
}
async function pickProject() {
  const folder = await call('pickFolder');
  if (folder) await openProject(folder);
}

/** Read the repository again. Draws only when something changed. */
async function loadHistory(force) {
  if (!H.repo) return;
  const { repo } = H;
  let data;
  try { data = await call('readProject', repo, H.limit); } catch (e) {
    if (repo !== H.repo) return;
    H.repo = null;
    render();
    throw e;
  }
  if (repo !== H.repo) return;
  const signature = JSON.stringify(data);
  if (!force && signature === H.signature) return;
  H.signature = signature;
  H.data = data;
  if (H.selected && H.selected !== 'work' && !data.commits.some((c) => c.hash === H.selected) && !H.results) H.selected = null;
  if (!H.selected || (H.selected === 'work' && !changeCount() && !data.pending)) H.selected = changeCount() || data.pending ? 'work' : data.head;
  drawHistory();
}

/* ---------- Actions ---------- */
const CONFLICT_NOTE = 'Some files were changed on both sides. Choose what to keep, then continue.';
/** Run a Git action, then show the result. Returns what the engine answered. */
async function git(name, args, { busy, done } = {}) {
  H.busy = busy || 'Working…';
  drawBar();
  let r;
  try { r = await call('actProject', H.repo, name, args); } finally {
    H.busy = null;
    await loadHistory(true).catch(() => {});
  }
  if (r.conflict) { H.selected = 'work'; drawHistory(); toast(CONFLICT_NOTE, true); } else if (r.ok && done) toast(done);
  return r;
}
const ask = (name, text, label, action, danger = true) => form(name, [h('p', {}, text)], label, action, { danger });

async function push(force) {
  const b = branchNow();
  const r = await git('push', { force }, { busy: 'Pushing…', done: `${b?.name || 'Branch'} pushed.` });
  if (r.need === 'remote') remoteDialog(() => push());
  if (r.need === 'force') {
    form('The server has other commits', [h('p', {}, 'The branch online has commits that yours does not. Usually you should pull first, then push.'),
      h('p', { class: 'soft' }, 'After an amend or rebase of your own work you can replace the online branch instead. GitHats refuses if someone pushed commits you have not fetched.')],
    'Pull first', async () => { setTimeout(() => pull().catch((e) => toast(e.message, true))); },
    { left: button('Replace online branch', async () => { close(); await push(true); }, 'quiet danger') });
  }
}
async function pull(how) {
  const r = await git('pull', { how }, { busy: 'Pulling…', done: 'Up to date with the server.' });
  if (r.need !== 'how') return;
  show('Both sides have new commits', h('p', {}, 'Choose how to combine your commits with the ones online.'),
    button([h('strong', {}, 'Rebase'), 'Puts your commits on top of theirs. Keeps a straight history.'], async () => { close(); await pull('rebase'); }, 'choice'),
    button([h('strong', {}, 'Merge'), 'Joins both with an extra merge commit.'], async () => { close(); await pull('merge'); }, 'choice'), h('footer', {}, cancel()));
}
function remoteDialog(next) {
  const url = h('input', { required: true, spellcheck: 'false', placeholder: 'https://github.com/you/project.git', name: 'remote' });
  form('Where should this go online?', [h('p', {}, 'Make an empty project on GitHub, GitLab or Bitbucket, then paste its address.'), field('Project address', url),
    h('div', {}, button('New project on GitHub', () => call('open', 'newRepo')))], 'Save and push', async () => {
    await git('addRemote', { url: url.value });
    setTimeout(() => next().catch((e) => toast(e.message, true)));
  });
}
function nameDialog(name, label, value, submit, action, extra) {
  const input = h('input', { required: true, value, spellcheck: 'false', name: 'name' });
  form(name, [field(label, input), extra], submit, () => action(input.value));
}
const branchDialog = (at) => nameDialog('New branch', 'Name', '', 'Create and switch', (name) => git('branch', { name, at }, { done: 'Branch created.' }),
  at && h('p', { class: 'soft' }, 'It starts at the commit you chose.'));
function stashDialog() {
  const text = h('input', { name: 'name', placeholder: 'Optional' });
  form('Stash changes', [h('p', {}, 'Puts all your uncommitted changes aside, including new files. Bring them back from the Stashes list.'), field('Note', text)], 'Stash',
    () => git('stash', { message: text.value.trim() }, { done: 'Changes stashed.' }));
}
function resetDialog(c) {
  const mode = h('select', { name: 'mode' }, h('option', { value: 'mixed' }, 'Keep my changes as uncommitted files'), h('option', { value: 'soft' }, 'Keep my changes, ready to commit'),
    h('option', { value: 'hard' }, 'Throw my changes away'));
  form(`Move ${branchNow()?.name || 'HEAD'} back to this commit?`, [h('p', { class: 'key' }, c.subject), h('p', {}, 'Commits after it leave the branch.'), field('What about the changes?', mode, 'Throwing away also deletes uncommitted changes to tracked files. That cannot be undone.')],
    'Move branch', () => git('reset', { hash: c.hash, mode: mode.value }, { done: 'Branch moved.' }), { danger: true });
}
async function discard(list) {
  const fresh = list.filter((f) => f.untracked);
  ask(list.length === 1 ? `Discard changes to ${list[0].path}?` : `Discard changes to ${list.length} files?`,
    [fresh.length < list.length && 'Your edits since the last commit are lost. This cannot be undone.', fresh.length && 'New files go to the recycle bin.'].filter(Boolean).join(' '), 'Discard', async () => {
      const tracked = list.filter((f) => !f.untracked).map((f) => f.path);
      if (fresh.length) await call('trashProjectFiles', H.repo, fresh.map((f) => f.path));
      if (tracked.length) await git('discard', { files: tracked }); else await loadHistory(true);
      toast('Changes discarded.');
    });
}
async function commitNow(andPush) {
  const amend = ui.amend.checked;
  if (!H.data.work.staged.length && !amend) {
    if (!H.data.work.unstaged.length) throw new Error('There is nothing to commit.');
    await git('stage', { files: H.data.work.unstaged.map((f) => f.path) });
  }
  await git('commit', { message: ui.message.value, amend }, { busy: 'Committing…', done: 'Committed.' });
  ui.message.value = '';
  ui.amend.checked = false;
  H.selected = H.data.head;
  drawHistory();
  if (andPush) await push();
}

/* ---------- Menus ---------- */
function openMenu(at, items) {
  menuBox.replaceChildren(...items.filter(Boolean).map(([text, action, cls]) => h('button', { type: 'button', role: 'menuitem', class: cls, onclick: async () => {
    menuBox.hidePopover();
    try { await action(); } catch (e) { toast(e.message, true); }
  } }, text)));
  document.body.append(menuBox);
  menuBox.showPopover();
  const box = menuBox.getBoundingClientRect();
  menuBox.style.left = `${Math.max(8, Math.min(at.x, innerWidth - box.width - 8))}px`;
  menuBox.style.top = `${Math.max(8, Math.min(at.y, innerHeight - box.height - 8))}px`;
  menuBox.querySelector('button')?.focus();
}
const under = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.bottom + 4 }; };
menuBox.addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const all = [...menuBox.children];
  all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
});

function commitMenu(at, c) {
  const b = branchNow();
  const isHead = c.hash === H.data.head;
  openMenu(at, [
    ['New branch here…', () => branchDialog(c.hash)],
    ['Tag this commit…', () => {
      const note = h('input', { name: 'note' });
      nameDialog('New tag', 'Name', '', 'Create tag', (name) => git('tag', { hash: c.hash, name, message: note.value.trim() }, { done: 'Tag created.' }), field('Note', note, 'Optional.'));
    }],
    !isHead && ['Look at this version', () => ask('Look at this version?', 'Your files change to how they were at this commit. Switch to a branch again when you are done.', 'Show it', () => git('switch', { hash: c.hash }), false)],
    !isHead && [`Copy onto ${b?.name || 'here'} (cherry-pick)`, () => git('cherryPick', { hash: c.hash }, { done: 'Commit copied.' })],
    ['Undo with a new commit (revert)', () => git('revert', { hash: c.hash }, { done: 'Commit reverted.' })],
    !isHead && b && [`Merge into ${b.name}`, () => git('merge', { hash: c.hash }, { done: 'Merged.' })],
    !isHead && b && [`Rebase ${b.name} onto this`, () => ask(`Rebase ${b.name}?`, `Replays your commits on top of "${c.subject}". They get new IDs, so avoid it if others already use this branch.`, 'Rebase', () => git('rebase', { hash: c.hash }, { done: 'Rebased.' }), false)],
    !isHead && [`Move ${b?.name || 'HEAD'} here (reset)…`, () => resetDialog(c), 'danger'],
    ['Tidy commits from here…', () => tidyDialog(c.hash)],
    ['Copy commit ID', async () => { await call('copy', c.hash); toast('Commit ID copied.'); }],
  ]);
}
function refMenu(at, r) {
  const b = branchNow();
  const local = r.kind === 'heads';
  const other = r.kind !== 'tags' && !r.current;
  openMenu(at, [
    other && [local ? `Switch to ${r.name}` : 'Work on this branch', () => switchRef(r)],
    other && b && [`Merge into ${b.name}`, () => git('merge', { ref: r.ref }, { done: `Merged ${r.name}.` })],
    other && b && [`Rebase ${b.name} onto this`, () => ask(`Rebase ${b.name}?`, `Replays your commits on top of ${r.name}. They get new IDs, so avoid it if others already use ${b.name}.`, 'Rebase', () => git('rebase', { ref: r.ref }, { done: 'Rebased.' }), false)],
    ['New branch from here…', () => branchDialog(r.hash)],
    local && ['Rename…', () => nameDialog(`Rename ${r.name}`, 'New name', r.name, 'Rename', (name) => git('renameBranch', { ref: r.ref, name }, { done: 'Renamed.' }))],
    r.kind === 'tags' && ['Push tag', async () => { const x = await git('pushTag', { ref: r.ref }, { busy: 'Pushing…', done: 'Tag pushed.' }); if (x.need) toast('Push the branch first, to set where this project lives online.', true); }],
    !r.current && [local || r.kind === 'tags' ? 'Delete…' : 'Delete online…', () => deleteRef(r), 'danger'],
  ]);
}
const switchRef = (r) => git('switch', { ref: r.ref }, { done: `Now on ${r.kind === 'remotes' ? r.name.split('/').slice(1).join('/') : r.name}.` });
function deleteRef(r) {
  if (r.kind === 'tags') { ask(`Delete tag ${r.name}?`, 'It is deleted on this computer. If it is online, it stays there.', 'Delete', () => git('deleteTag', { ref: r.ref }, { done: 'Tag deleted.' })); return; }
  ask(`Delete ${r.name}?`, r.kind === 'remotes' ? 'This deletes the branch online, for everyone.' : 'This deletes the branch on this computer. If it is online, it stays there.', 'Delete', async () => {
    const x = await git('deleteBranch', { ref: r.ref }, { done: 'Branch deleted.' });
    if (x.need === 'force') setTimeout(() => ask(`${r.name} has commits found nowhere else`, 'They were never merged. Deleting the branch loses them.', 'Delete anyway', () => git('deleteBranch', { ref: r.ref, force: true }, { done: 'Branch deleted.' })));
  });
}

/* ---------- Drawing ---------- */
function drawHistory() {
  if (!H.data) return;
  drawBar(); drawAlert(); drawSide(); drawList(); drawDetail();
  if (H.view === 'insights') loadInsights().catch((e) => toast(e.message, true));
}
function setView(view) {
  H.view = view;
  mainArea.hidden = view !== 'graph';
  insightsRoot.hidden = view !== 'insights';
  drawBar();
  if (view === 'insights') loadInsights().catch((e) => toast(e.message, true));
  else { tip.hidden = true; markSelected()?.scrollIntoView({ block: 'nearest' }); }
}
function moreMenu(at) {
  openMenu(at, [
    ['Compare branches…', () => compareDialog()],
    ['Find lost commits…', recentDialog],
    ['Open the folder', () => call('showRepo', H.repo)],
  ]);
}

function drawBar() {
  const d = H.data;
  const b = d && branchNow();
  const known = [...new Set([H.repo, ...(state.projects || []), ...(scan || []).map((r) => r.path)].filter(Boolean))];
  const pick = h('select', { class: 'fit', 'aria-label': 'Project' }, known.map((p) => h('option', { value: p, title: p }, p.split(/[\\/]/).at(-1))), h('option', { value: '' }, 'Open another folder…'));
  pick.value = H.repo || '';
  pick.addEventListener('change', async () => {
    const to = pick.value;
    pick.value = H.repo;
    try { await (to ? openProject(to) : pickProject()); } catch (e) { toast(e.message, true); }
  });
  const off = !d || Boolean(H.busy);
  const act = (text, action, cls = '') => button(text, action, cls, { disabled: off });
  const branch = h('button', { type: 'button', class: 'now', title: 'Branch options', disabled: off, onclick: (e) => b && refMenu(under(e.currentTarget), b) }, b ? b.name : d?.work.branch || 'No branch');
  ui.bar.replaceChildren(pick, branch, act('Fetch', () => git('fetch', {}, { busy: 'Fetching…', done: 'Checked for new commits.' })),
    act(b?.behind ? `Pull ${b.behind}` : 'Pull', () => pull()), act(b?.ahead ? `Push ${b.ahead}` : 'Push', () => push(), b?.ahead || (b && !b.upstream) ? 'primary' : ''),
    act('Branch', () => branchDialog()), act('Stash', stashDialog),
    h('button', { type: 'button', disabled: off, onclick: (e) => moreMenu(under(e.currentTarget)) }, 'More'),
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'View' }, [['graph', 'Graph'], ['insights', 'Insights']].map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(H.view === id), onclick: () => setView(id) }, name))), search,
    h('span', { class: 'soft small', role: 'status' }, H.busy || ''));
}

function drawAlert() {
  const { pending, work } = H.data;
  const names = { merge: 'merge', rebase: 'rebase', 'cherry-pick': 'cherry-pick', revert: 'revert' };
  ui.alert.replaceChildren(...(pending ? [h('div', { class: 'notice' }, h('p', { class: 'grow' }, `A ${names[pending]} is waiting for you. ${work.conflicts.length ? `${plural(work.conflicts.length, 'file')} to resolve.` : 'Everything is resolved.'}`),
    button('Stop and go back', () => git('abort', {}, { done: `The ${names[pending]} was undone.` })),
    button('Continue', () => git('continue', {}, { done: 'Done.' }), 'primary', { disabled: work.conflicts.length > 0 }))] : []));
}

function drawSide() {
  const group = (name, items, empty) => h('details', { open: true }, h('summary', {}, name, h('span', { class: 'soft' }, ` ${items.length}`)), items.length ? items : h('p', { class: 'soft small' }, empty));
  const item = (r) => {
    const el = h('div', { class: `ref${r.current ? ' on' : ''}` }, h('button', { type: 'button', class: 'clip', title: r.name, 'aria-current': r.current ? 'true' : null, onclick: () => jump(r.hash) }, r.name),
      r.ahead || r.behind ? h('span', { class: 'small soft', title: `${r.ahead} to push, ${r.behind} to pull` }, `${r.ahead ? `↑${r.ahead}` : ''}${r.behind ? `↓${r.behind}` : ''}`) : null,
      h('button', { type: 'button', class: 'more', 'aria-label': `Actions for ${r.name}`, onclick: (e) => refMenu(under(e.currentTarget), r) }, '⋯'));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); refMenu({ x: e.clientX, y: e.clientY }, r); });
    if (r.kind !== 'tags' && !r.current) el.firstChild.addEventListener('dblclick', () => switchRef(r).catch((e) => toast(e.message, true)));
    return el;
  };
  const of = (kind) => H.data.refs.filter((r) => r.kind === kind).map(item);
  const open = [...ui.side.querySelectorAll('details')].map((d) => d.open);
  const top = ui.side.scrollTop;
  ui.side.replaceChildren(group('Branches', of('heads'), 'None yet'), group('Online', of('remotes'), 'Not pushed yet'), group('Tags', of('tags'), 'None'),
    group('Stashes', H.data.stashes.map((s) => h('div', { class: 'ref' }, h('span', { class: 'clip grow', title: s.text }, s.text), h('button', { type: 'button', class: 'more', 'aria-label': `Actions for stash ${s.text}`, onclick: (e) => openMenu(under(e.currentTarget), [
      ['Bring back', () => git('stashPop', { id: s.id }, { done: 'Changes are back.' })],
      ['Delete…', () => ask('Delete this stash?', 'The changes in it are lost.', 'Delete', () => git('stashDrop', { id: s.id }, { done: 'Stash deleted.' })), 'danger']]) }, '⋯'))), 'None'));
  if (open.length) ui.side.querySelectorAll('details').forEach((d, i) => { d.open = open[i]; });
  ui.side.scrollTop = top;
}

const laneX = (i) => 10 + i * LANE;
function graphCell(row, kind) {
  const mid = ROW / 2;
  const shapes = row.pieces.map(([a, b, half, color]) => {
    const [y0, y1] = half ? [mid, ROW] : [0, mid];
    const [x0, x1] = [laneX(a), laneX(b)];
    return ['path', `g${color}`, { d: x0 === x1 ? `M${x0} ${y0}V${y1}` : `M${x0} ${y0}C${x0} ${y0 + mid * 0.6} ${x1} ${y1 - mid * 0.6} ${x1} ${y1}` }];
  });
  shapes.push(['circle', `node g${row.color} ${kind}`, { cx: laneX(row.col), cy: mid, r: kind === 'head' ? 6 : 4.5 }]);
  const width = laneX(Math.min(row.width, MAX_LANES)) + 2;
  const el = svg(`0 0 ${width} ${ROW}`, 'graph', shapes);
  el.setAttribute('width', width);
  el.setAttribute('height', ROW);
  return el;
}

function refChips(hash) {
  const at = H.data.refs.filter((r) => r.hash === hash);
  const me = accountOf(H.data.identity.email);
  // One chip when a branch and its online copy are at the same place.
  const synced = new Set(at.filter((r) => r.kind === 'heads' && r.upstream).map((r) => r.upstream));
  const chips = at.filter((r) => !synced.has(r.ref)).sort((a, b) => b.current - a.current)
    .map((r) => h('span', { class: `chip ${r.kind}${r.current ? ' on' : ''}`, title: r.name }, r.current && me ? hat(me.color) : null, r.name));
  if (hash === H.data.head && !branchNow()) chips.unshift(h('span', { class: 'chip on' }, 'You are here'));
  return chips.length > 3 ? [...chips.slice(0, 3), h('span', { class: 'chip', title: at.map((r) => r.name).join(', ') }, `+${chips.length - 3}`)] : chips;
}

function drawList() {
  const { commits, head, work } = H.data;
  const count = changeCount();
  const showWork = !H.results && (count || H.data.pending);
  const shown = H.results || (showWork ? [{ hash: 'work', parents: head ? [head] : [] }, ...commits] : commits);
  const graph = H.results ? null : layoutGraph(shown);
  const top = ui.list.scrollTop;
  ui.list.replaceChildren(...shown.map((c, i) => {
    const isWork = c.hash === 'work';
    const kind = isWork ? 'open' : c.hash === head ? 'head' : c.parents.length > 1 ? 'merge' : '';
    const owner = !isWork && accountOf(c.email);
    const el = h('div', { class: `commit${isWork ? ' work' : ''}`, role: 'option', id: `c-${c.hash}`, 'aria-selected': String(c.hash === H.selected) },
      graph && graphCell(graph[i], kind),
      h('span', { class: 'subject' }, isWork ? null : refChips(c.hash), h('span', { class: 'clip' }, isWork ? (count ? `${plural(count, 'change')} not committed` : 'Ready to continue') : c.subject || '(no message)')),
      isWork ? null : [h('span', { class: 'who', title: c.email }, owner ? hat(owner.color) : null, h('span', { class: 'clip' }, c.name)), h('time', { datetime: c.date, title: new Date(c.date).toLocaleString() }, when(c.date)), h('span', { class: 'mono soft id' }, c.hash.slice(0, 7))]);
    el.addEventListener('click', () => pickCommit(c.hash));
    if (!isWork) el.addEventListener('contextmenu', (e) => { e.preventDefault(); pickCommit(c.hash); commitMenu({ x: e.clientX, y: e.clientY }, c); });
    return el;
  }));
  if (!shown.length) ui.list.append(h('p', { class: 'soft h-empty' }, H.results ? 'No commits match.' : 'No commits yet. Add some files to this folder and they show up here.'));
  if (!H.results && commits.length >= H.limit) ui.list.append(h('p', { class: 'soft h-empty' }, 'Loading older commits…'));
  ui.list.scrollTop = top;
  markSelected();
}
function markSelected() {
  for (const el of ui.list.querySelectorAll('[aria-selected=true]')) el.setAttribute('aria-selected', 'false');
  const el = document.getElementById(`c-${H.selected}`) || [...ui.list.children].find((x) => x.id === `c-${H.selected}`);
  el?.setAttribute('aria-selected', 'true');
  if (el) ui.list.setAttribute('aria-activedescendant', el.id);
  return el;
}
function pickCommit(hash, scroll) {
  H.selected = hash;
  const el = markSelected();
  if (scroll) el?.scrollIntoView({ block: scroll });
  drawDetail();
}
async function jump(hash) {
  if (H.results) { search.value = ''; H.query = ''; H.results = null; drawList(); }
  if (!H.data.commits.some((c) => c.hash === hash)) { H.limit = Math.max(H.limit, 5000); await loadHistory(true); }
  if (H.data.commits.some((c) => c.hash === hash)) pickCommit(hash, 'center');
  else {
    // Too far back for the graph: show it as a search result instead.
    search.value = hash;
    H.query = hash;
    H.results = await call('searchProject', H.repo, hash);
    drawList();
    pickCommit(hash);
  }
}

let growing = false;
ui.list.addEventListener('scroll', async () => {
  if (growing || H.results || !H.data || H.data.commits.length < H.limit || ui.list.scrollTop + ui.list.clientHeight < ui.list.scrollHeight - 600) return;
  growing = true;
  H.limit += Math.max(PAGE_SIZE * 2, H.limit);
  try { await loadHistory(true); } catch (e) { toast(e.message, true); } finally { growing = false; }
});
ui.list.addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 12, PageUp: -12 }[e.key];
  const all = [...ui.list.querySelectorAll('.commit')];
  if (step) {
    e.preventDefault();
    const at = all.findIndex((x) => x.id === `c-${H.selected}`);
    const to = all[Math.max(0, Math.min(all.length - 1, at + step))];
    if (to) pickCommit(to.id.slice(2), 'nearest');
  } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    const c = [...H.data.commits, ...(H.results || [])].find((x) => x.hash === H.selected);
    if (c) { e.preventDefault(); commitMenu(under(markSelected()), c); }
  }
});
let typing;
search.addEventListener('input', () => {
  clearTimeout(typing);
  if (H.view !== 'graph') setView('graph');
  typing = setTimeout(async () => {
    const q = search.value.trim();
    H.query = q;
    try {
      const found = q ? await call('searchProject', H.repo, q) : null;
      if (q !== H.query) return;
      H.results = found;
      drawList();
      if (!found) markSelected()?.scrollIntoView({ block: 'center' });
    } catch (e) { toast(e.message, true); }
  }, 250);
});

/* ---------- Details ---------- */
const TYPE_LETTER = { new: 'A', changed: 'M', deleted: 'D', renamed: 'R', copied: 'C', conflict: '!' };
const fileRow = (f, where, ...rest) => {
  const back = typeof rest[0] === 'function' ? rest.shift() : undefined;
  const el = h('div', { class: 'file' }, h('span', { class: `type ${f.type}`, title: f.type, 'aria-label': f.type }, TYPE_LETTER[f.type]),
  h('button', { type: 'button', class: 'link name path', title: f.from ? `${f.from} → ${f.path}` : f.path, onclick: () => diffDialog(where, f, back).catch((e) => toast(e.message, true)) }, h('span', {}, f.path)),
  f.add !== undefined ? h('span', { class: 'small nums' }, h('span', { class: 'plus' }, `+${f.add}`), ' ', h('span', { class: 'minus' }, `−${f.del}`)) : null, rest);
  if (!f.untracked) el.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, [['See changes', () => diffDialog(where, f, back)], ['File history', () => fileDialog(f.path)], ['Who wrote each line', () => fileDialog(f.path, 'lines')]]); });
  return el;
};

let detailRun = 0;
async function drawDetail() {
  const run = ++detailRun;
  if (H.selected === 'work') { drawWork(); return; }
  const c = [...H.data.commits, ...(H.results || [])].find((x) => x.hash === H.selected);
  if (!c) { ui.detail.replaceChildren(h('p', { class: 'soft' }, 'Choose a commit to see what changed.')); return; }
  let full;
  try { full = await call('commitProject', H.repo, c.hash); } catch (e) { toast(e.message, true); return; }
  if (run !== detailRun) return; // another commit was picked meanwhile
  const [first, ...rest] = full.message.split('\n');
  const owner = accountOf(c.email);
  ui.detail.replaceChildren(h('h2', {}, first), rest.join('\n').trim() ? h('p', { class: 'body' }, rest.join('\n').trim()) : '',
    h('p', { class: 'small author' }, owner ? hat(owner.color) : null, h('span', {}, h('strong', {}, c.name), h('span', { class: 'soft' }, ` ${c.email}`))),
    h('p', { class: 'small soft' }, `${new Date(c.date).toLocaleString()}  `, h('span', { class: 'mono' }, c.hash.slice(0, 10))),
    c.parents.length ? h('p', { class: 'small' }, c.parents.length > 1 ? 'Merge of ' : 'After ', c.parents.map((p, i) => [i ? ' and ' : '', h('button', { type: 'button', class: 'link mono', onclick: () => jump(p) }, p.slice(0, 7))])) : '',
    h('div', { class: 'bar' }, h('button', { type: 'button', onclick: (e) => commitMenu(under(e.currentTarget), c) }, 'Actions…')),
    h('h3', {}, plural(full.files.length, 'file')), h('div', {}, full.files.slice(0, 500).map((f) => fileRow(f, c.hash))),
    full.files.length > 500 ? h('p', { class: 'soft small' }, `${full.files.length - 500} more files are not listed.`) : '');
}

function drawWork() {
  const { work, identity, pending } = H.data;
  const me = accountOf(identity.email);
  const all = (list) => list.map((f) => f.path);
  const small = (text, action, label) => button(text, action, 'quiet tiny', { 'aria-label': label });
  const section = (name, list, where, top, each) => (list.length ? [h('div', { class: 'files-head' }, h('h3', { class: 'grow' }, `${name} ${list.length}`), top), list.slice(0, 500).map((f) => fileRow(f, where, ...each(f)))] : []);
  const typingNow = document.activeElement === ui.message;
  ui.detail.replaceChildren(...[h('h2', {}, 'Your changes'),
    section('Conflicts', work.conflicts, 'unstaged', null, (f) => [small('Keep mine', () => git('resolve', { files: [f.path], side: 'mine' }), `Keep my version of ${f.path}`),
      small('Keep theirs', () => git('resolve', { files: [f.path], side: 'theirs' }), `Keep their version of ${f.path}`), small('Resolved', () => git('stage', { files: [f.path] }), `Mark ${f.path} as resolved`)]),
    work.conflicts.length ? h('p', { class: 'soft small' }, 'To combine both versions, edit the file yourself, save it, then press Resolved.') : null,
    section('Ready to commit', work.staged, 'staged', small('Remove all', () => git('unstage', { files: work.staged.flatMap((f) => [f.path, f.from].filter(Boolean)) })), (f) => [small('Remove', () => git('unstage', { files: [f.path, f.from].filter(Boolean) }), `Do not commit ${f.path}`)]),
    section('Changed', work.unstaged, 'unstaged', [small('Discard all', () => discard(work.unstaged)), small('Add all', () => git('stage', { files: all(work.unstaged) }))],
      (f) => [small('Discard', () => discard([f]), `Discard ${f.path}`), small('Add', () => git('stage', { files: [f.path] }), `Add ${f.path} to the commit`)]),
    pending ? null : h('div', { class: 'commit-box' }, ui.message, h('label', { class: 'check small' }, ui.amend, 'Change the last commit instead'),
      h('p', { class: 'small author' }, me ? hat(me.color) : null, h('span', {}, 'Committing as ', h('strong', {}, me ? title(me) : identity.name || 'no name'), h('span', { class: 'soft' }, ` ${identity.email || 'no email set'}`))),
      h('div', { class: 'bar' }, button(work.staged.length ? 'Commit' : 'Commit all', () => commitNow(false), 'primary'), button('Commit and push', () => commitNow(true)))),
  ].flat(3).filter(Boolean));
  if (typingNow) ui.message.focus();
}
ui.amend.addEventListener('change', async () => {
  if (!ui.amend.checked || ui.message.value.trim() || !H.data.head) return;
  try { ui.message.value = (await call('commitProject', H.repo, H.data.head)).message; } catch { /* keep it empty */ }
});

modal.addEventListener('close', () => {
  if (modal.open) return; // another dialog opened straight after
  modal.classList.remove('wide');
  if (modal.contains($('#toast'))) document.body.append($('#toast'));
  modal.replaceChildren();
});

/* ---------- Page ---------- */
views.history = () => {
  const start = () => [header('History', 'See every commit as a graph, and commit, push, merge and rebase from here.', button('Open folder', pickProject, 'primary')),
    (state.projects || []).length ? h('div', { class: 'list' }, state.projects.map((p) => h('div', { class: 'row' }, h('div', { class: 'grow' }, h('strong', {}, p.split(/[\\/]/).at(-1)), h('p', { class: 'soft small mono clip' }, p)),
      button('Remove', async () => { await call('forgetProject', p); await refresh(); }, 'quiet', { 'aria-label': `Remove ${p} from this list` }), button('Open', () => openProject(p), '', { 'aria-label': `Open ${p}` }))))
      : empty('Open your first project', 'Choose a project folder. If it is not a Git repository yet, GitHats can make it one.', button('Open folder', pickProject, 'primary'))];
  return H.repo ? null : start();
};
const mainArea = h('div', { class: 'h-main' }, ui.side, ui.list, ui.detail);
/** Show the page's lasting elements. Returns false when no project is open. */
function showHistory() {
  if (!H.repo) return false;
  if (!historyRoot.isConnected) {
    const top = ui.list.scrollTop;
    main.replaceChildren(historyRoot);
    ui.list.scrollTop = top || H.scroll || 0;
  }
  return true;
}
