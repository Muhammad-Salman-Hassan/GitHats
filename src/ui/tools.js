'use strict';
// Dialogs around the graph: file history, comparing, partial commits, tidying and recovery.

/* ---------- One file ---------- */
async function fileDialog(file, tab = 'versions') {
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'View' }, [['versions', 'Versions'], ['lines', 'Who wrote each line']].map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(id === tab), onclick: () => fileDialog(file, id).catch((e) => toast(e.message, true)) }, name)));
  let body;
  if (tab === 'versions') {
    const log = await call('fileHistoryProject', H.repo, file);
    body = log.length ? h('div', { class: 'scroll tall' }, log.map((c) => h('div', { class: 'version' }, h('button', { type: 'button', class: 'pick-commit', onclick: () => diffDialog(c.hash, c, () => fileDialog(file)).catch((e) => toast(e.message, true)) },
      h('span', { class: 'clip grow' }, c.subject || '(no message)', c.from ? h('span', { class: 'soft' }, ` (was ${c.from})`) : null), h('span', { class: 'soft small' }, `${c.name}, ${when(c.date)}`)),
    c.type === 'deleted' ? null : h('button', { type: 'button', class: 'quiet tiny', 'aria-label': `Bring back the version from ${c.subject}`, onclick: () => ask('Bring back this version?', `${c.path} goes back to how it was on ${when(c.date)}. Changes to it that you have not committed are lost.`, 'Bring back', () => git('restoreFile', { hash: c.hash, files: [c.path] }, { done: 'Version is back, ready to commit.' })) }, 'Bring back'))))
      : h('p', { class: 'soft' }, 'This file is not in any commit yet.');
  } else {
    let b;
    try { b = await call('blameProject', H.repo, file); } catch (e) { b = { problem: /no such path/i.test(e.message) ? 'This file is not in the latest commit.' : e.message }; }
    body = b.problem ? h('p', { class: 'soft' }, b.problem) : h('div', { class: 'diff blame mono', tabindex: 0 }, b.lines.map((l, i) => {
      const c = b.commits[l.hash];
      const first = b.lines[i - 1]?.hash !== l.hash;
      return h('div', { class: first ? 'first' : '' }, h('button', { type: 'button', class: 'link by', title: `${c.subject}\n${c.name}, ${when(c.date)}`, tabindex: first ? null : -1, onclick: () => { close(); setView('graph'); jump(l.hash).catch((e) => toast(e.message, true)); } }, first ? `${c.name}, ${when(c.date)}` : ''), h('span', { class: 'soft no' }, String(i + 1)), l.text || ' ');
    }));
  }
  show(file, tabs, body, h('footer', {}, cancel('Close')));
  modal.classList.add('wide');
}

/* ---------- Changes in one file ---------- */
async function diffDialog(where, f, back) {
  const d = await call('diffProject', H.repo, where, f);
  const lines = d.text.split('\n');
  const from = lines.findIndex((l) => l.startsWith('@@'));
  const last = Math.min(lines.length, from + 4000);
  const kind = (l) => ({ '+': 'plus', '-': 'minus', '@': 'hunk' })[l[0]] || '';
  const chosen = new Set();
  const verb = where === 'staged' ? 'Remove' : 'Add';
  const go = button('', async () => {
    await git('pickLines', { where, path: f.path, text: d.text, lines: [...chosen] }, { done: where === 'staged' ? 'Lines removed from the commit.' : 'Lines added to the commit.' });
    close();
  }, 'primary');
  const boxes = new Map();
  const update = () => { go.textContent = chosen.size ? `${verb} ${plural(chosen.size, 'line')}` : `${verb} chosen lines`; go.disabled = !chosen.size; boxes.forEach((box, i) => { box.checked = chosen.has(i); }); };
  const rows = [];
  for (let i = from; from >= 0 && i < last; i++) {
    const l = lines[i];
    if (!l && i === lines.length - 1) break;
    let box = null;
    if (d.split && /^[+-]/.test(l)) {
      box = h('input', { type: 'checkbox', 'aria-label': `Choose line: ${l}` });
      box.addEventListener('change', () => { chosen[box.checked ? 'add' : 'delete'](i); update(); });
      boxes.set(i, box);
    } else if (d.split && l[0] === '@') {
      let end = i + 1;
      while (end < lines.length && !lines[end].startsWith('@@ ')) end++;
      const own = Array.from({ length: end - i }, (_, n) => i + n).filter((n) => /^[+-]/.test(lines[n]));
      box = h('button', { type: 'button', class: 'tiny', onclick: () => { const all = own.every((n) => chosen.has(n)); own.forEach((n) => chosen[all ? 'delete' : 'add'](n)); update(); } }, 'Choose section');
    }
    rows.push(h(box?.type === 'checkbox' ? 'label' : 'div', { class: `dl ${kind(l)}` }, d.split ? h('span', { class: `pickbox${l[0] === '@' ? ' wide' : ''}` }, box) : null, l || ' '));
  }
  update();
  show(f.path, d.split ? h('p', { class: 'soft' }, `Tick lines to ${where === 'staged' ? 'take them out of' : 'put only those in'} the next commit.`) : null,
    rows.length ? h('div', { class: 'diff mono', tabindex: 0 }, rows) : h('p', { class: 'soft' }, /Binary files/.test(d.text) ? 'This is not a text file, so there is nothing to show.' : 'No text changed.'),
    d.cut || lines.length > last ? h('p', { class: 'soft small' }, 'Only the first part is shown.') : null,
    h('footer', {}, h('span', { class: 'left' }, back ? button('Back', back, 'quiet') : f.untracked ? null : button('File history', () => fileDialog(f.path), 'quiet')), cancel('Close'), d.split ? go : null));
  modal.classList.add('wide');
}

/* ---------- Comparing ---------- */
async function compareDialog(from, to) {
  const options = [...H.data.refs.map((r) => [r.ref, r.name])];
  if (!branchNow()) options.unshift([H.data.head, 'This version']);
  if (options.length < 2) throw new Error('You need at least two branches or tags to compare.');
  const a = from || branchNow()?.ref || H.data.head;
  const b = to || options.find(([v]) => v !== a)[0];
  const d = await call('compareProject', H.repo, a, b);
  const name = (v) => options.find(([o]) => o === v)?.[1] || 'This version';
  const choose = (label, value, change) => {
    const el = h('select', { 'aria-label': label }, options.map(([v, t]) => h('option', { value: v }, t)));
    el.value = value;
    el.addEventListener('change', () => change(el.value).catch((e) => toast(e.message, true)));
    return el;
  };
  const list = (title2, commits) => h('section', { class: 'grow' }, h('h3', {}, title2), commits.length ? commits.map((c) => h('button', { type: 'button', class: 'pick-commit', onclick: () => { close(); setView('graph'); jump(c.hash).catch((e) => toast(e.message, true)); } }, h('span', { class: 'clip grow' }, c.subject), h('span', { class: 'soft small' }, when(c.date)))) : h('p', { class: 'soft small' }, 'Nothing'));
  const again = () => compareDialog(a, b);
  show('Compare', h('div', { class: 'bar pick' }, choose('First', a, (v) => compareDialog(v, b)), 'with', choose('Second', b, (v) => compareDialog(a, v)), button('Swap', () => compareDialog(b, a), 'quiet')),
    h('div', { class: 'scroll tall' }, h('div', { class: 'sides' }, list(`Only on ${name(b)} (${d.ahead.length}${d.ahead.length === 300 ? '+' : ''})`, d.ahead), list(`Only on ${name(a)} (${d.behind.length}${d.behind.length === 300 ? '+' : ''})`, d.behind)),
      h('h3', {}, `${plural(d.files.length, 'file')} changed on ${name(b)}`), d.files.slice(0, 500).map((f) => fileRow(f, { base: d.base, head: d.head }, again)), d.files.length > 500 ? h('p', { class: 'soft small' }, 'Only the first 500 are listed.') : null),
    h('footer', {}, cancel('Close')));
  modal.classList.add('wide');
}

/* ---------- Tidying ---------- */
async function tidyDialog(hash) {
  let steps = (await call('tidyListProject', H.repo, hash)).map((c) => ({ ...c, was: c.message, action: 'pick' }));
  const b = branchNow();
  const pushed = b?.upstream && !b.gone && steps.length > b.ahead;
  const box = h('div', { class: 'scroll tall steps' });
  const draw = (focus) => {
    box.replaceChildren(...steps.map((c, i) => {
      const act = h('select', { class: 'fit', 'aria-label': `What to do with ${c.was.split('\n')[0]}` }, h('option', { value: 'pick' }, 'Keep'), i ? h('option', { value: 'join' }, 'Join to above') : null, h('option', { value: 'drop' }, 'Delete'));
      act.value = c.action;
      act.addEventListener('change', () => { c.action = act.value; draw(`${i} select`); });
      const text = h('textarea', { rows: Math.min(4, c.message.split('\n').length), 'aria-label': 'Message', disabled: c.action !== 'pick' });
      text.value = c.message;
      text.addEventListener('input', () => { c.message = text.value; });
      const move = (by, label, name) => h('button', { type: 'button', class: `quiet tiny ${label}`, disabled: !steps[i + by], 'aria-label': `Move ${name}: ${c.was.split('\n')[0]}`, onclick: () => {
        [steps[i], steps[i + by]] = [steps[i + by], steps[i]];
        if (steps[0].action === 'join') steps[0].action = 'pick';
        draw(`${i + by} .${label}`);
      } }, name === 'earlier' ? '↑' : '↓');
      return h('div', { class: `step ${c.action}` }, h('span', { class: 'actions' }, move(-1, 'up', 'earlier'), move(1, 'down', 'later')), h('div', { class: 'grow' }, text, h('p', { class: 'soft small' }, `${c.name}, ${when(c.date)}`)), act);
    }));
    if (focus) { const [i, q] = focus.split(' '); const el = box.children[i].querySelector(q); (el.disabled ? box.children[i].querySelector('button:not(:disabled), select') : el).focus(); }
  };
  draw();
  form('Tidy commits', [h('p', {}, 'Oldest first. Edit a message to rename a commit, use the arrows to reorder, or join small commits into one. Joined messages are kept together.'),
    pushed ? h('p', { class: 'notice' }, 'Some of these are already online. After tidying you must replace the online branch, so only do this if nobody else uses it.') : null, box,
    h('p', { class: 'soft small' }, 'Changed your mind later? The old commits stay under More > Find lost commits for a while.')], 'Tidy', async () => {
    await git('tidy', { steps: steps.map(({ hash: id, action, message, was }) => ({ hash: id, action, message: action === 'pick' && message.trim() !== was ? message : undefined })) }, { busy: 'Tidying…', done: 'Commits tidied.' });
  });
  modal.classList.add('wide');
}

/* ---------- Recovering ---------- */
async function recentDialog() {
  const list = await call('recentProject', H.repo);
  show('Find lost commits', h('p', { class: 'soft' }, 'Every place your work has been lately, even after a reset, tidy or deleted branch. Put a new branch on one to get it back.'),
    list.length ? h('div', { class: 'scroll tall' }, list.map((r) => h('div', { class: 'version' }, h('div', { class: 'grow' }, h('strong', { class: 'clip block' }, r.subject), h('p', { class: 'soft small clip' }, `${when(r.date)}, ${r.did}`)), r.hash === H.data.head ? h('span', { class: 'soft small' }, 'You are here') : h('button', { type: 'button', class: 'tiny', 'aria-label': `New branch at ${r.subject}`, onclick: () => branchDialog(r.hash) }, 'New branch'))))
      : h('p', { class: 'soft' }, 'Nothing yet.'), h('footer', {}, cancel('Close')));
  modal.classList.add('wide');
}
