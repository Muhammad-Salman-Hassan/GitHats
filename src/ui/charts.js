'use strict';
// The Insights view: a project's history as charts. Every mark opens the commits behind it.
const RANGES = [['30', 'Last 30 days'], ['90', 'Last 3 months'], ['365', 'Last 12 months'], ['0', 'All time']];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const I = { repo: null, key: '', data: null, days: 365, email: '', tables: new Set(), loading: false };
const insightsRoot = h('div', { class: 'insights' });
const tip = h('div', { class: 'tip', role: 'status', hidden: true });

function shape(tag, cls, props = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (cls) el.setAttribute('class', cls);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}
const num = (n) => n.toLocaleString();
const compact = (n) => (Math.abs(n) >= 10000 ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : num(n));
const dayText = (day, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { ...opts, timeZone: 'UTC' });
const bucketText = (unit, start) => ({ day: () => dayText(start), week: () => `Week of ${dayText(start)}`, month: () => dayText(start, { month: 'long', year: 'numeric' }), year: () => start.slice(0, 4) })[unit]();
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Show a tooltip beside a mark. The value comes first, its name after it. */
function showTip(box, name, rows) {
  tip.replaceChildren(h('p', { class: 'soft small' }, name), ...rows.map(([value, label, cls]) => h('p', {}, cls && h('span', { class: `key-line ${cls}` }), h('strong', {}, value), ` ${label}`)));
  insightsRoot.append(tip);
  tip.hidden = false;
  const t = tip.getBoundingClientRect();
  const top = box.top - t.height - 8;
  tip.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - t.width / 2, innerWidth - t.width - 8))}px`;
  tip.style.top = `${top < 8 ? box.bottom + 8 : top}px`;
}
/**
 * Hover, click and keyboard for a chart. One Tab stop; arrow keys move between marks.
 * marks: { hit, lit, name, rows, open }. `row` is how many marks up/down jumps.
 */
function interactive(chart, marks, row = 1) {
  let at = -1;
  const pick = (i) => {
    marks[at]?.lit.forEach((el) => el.classList.remove('lit'));
    at = i;
    if (i < 0) { tip.hidden = true; return; }
    marks[i].lit.forEach((el) => el.classList.add('lit'));
    showTip(marks[i].hit.getBoundingClientRect(), marks[i].name, marks[i].rows);
  };
  marks.forEach((m, i) => {
    m.hit.addEventListener('pointerenter', () => pick(i));
    m.hit.addEventListener('click', () => { pick(-1); m.open?.(); });
    if (m.open) m.hit.classList.add('can');
  });
  chart.addEventListener('pointerleave', () => pick(-1));
  chart.addEventListener('focusout', () => pick(-1));
  chart.setAttribute('tabindex', '0');
  chart.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row }[e.key];
    if (step && marks.length) { e.preventDefault(); pick(at < 0 ? marks.length - 1 : Math.max(0, Math.min(marks.length - 1, at + step))); }
    if (e.key === 'Enter' && at >= 0) { const m = marks[at]; pick(-1); m.open?.(); }
    if (e.key === 'Escape') pick(-1);
  });
  return chart;
}

/** Columns that grow from one baseline. A series with sign -1 grows downwards. */
function columns(width, { items, unit }, series, label) {
  const height = 190;
  const [left, right, top, bottom] = [44, 6, 10, 22];
  const most = (sign) => Math.max(0, ...series.filter((x) => x.sign === sign).flatMap((x) => items.map(x.value)));
  const up = stats.ticks(Math.max(most(1), most(-1)));
  const step = up[1];
  const max = Math.max(step, Math.ceil(most(1) / step) * step);
  const min = -Math.ceil(most(-1) / step) * step;
  const y = (v) => top + ((max - v) / (max - min)) * (height - top - bottom);
  const slot = (width - left - right) / items.length;
  const bar = Math.max(1, Math.min(24, slot - 2));
  const chart = shape('svg', 'chart', { width, height, role: 'group', 'aria-label': `${label}. Use the arrow keys to read each value.` });
  for (let v = min; v <= max; v += step) {
    chart.append(shape('line', v ? 'grid' : 'grid base', { x1: left, x2: width - right, y1: y(v), y2: y(v) }), shape('text', 'axis end', { x: left - 8, y: y(v) + 4 }, compact(Math.abs(v))));
  }
  let free = 0;
  const marks = items.map((b, i) => {
    const x = left + i * slot + (slot - bar) / 2;
    const lit = series.map((one) => {
      const v = one.value(b);
      if (!v) return null;
      const size = Math.max(2, Math.abs(y(v * one.sign) - y(0)));
      const r = Math.min(4, bar / 2, size);
      const d = one.sign > 0 ? `M${x} ${y(0)}v${r - size}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${size - r}z` : `M${x} ${y(0) + 1}v${size - r}q0 ${r} ${r} ${r}h${bar - 2 * r}q${r} 0 ${r} ${-r}v${r - size}z`;
      return shape('path', one.cls, { d });
    }).filter(Boolean);
    const text = { day: () => dayText(b.start, { day: 'numeric', month: 'short' }), week: () => dayText(b.start, { day: 'numeric', month: 'short' }), month: () => dayText(b.start, { month: 'short', year: '2-digit' }), year: () => b.start.slice(0, 4) }[unit]();
    if (left + i * slot >= free && left + i * slot + 46 < width) { chart.append(shape('text', 'axis', { x: left + i * slot, y: height - 5 }, text)); free = left + i * slot + 76; }
    const hit = shape('rect', 'hit', { x: left + i * slot, y: top, width: slot, height: height - top - bottom });
    chart.append(...lit, hit);
    return { hit, lit, name: bucketText(unit, b.start), rows: series.map((one) => [num(one.value(b)), one.name, series.length > 1 ? one.cls : '']), open: b.commits.length ? () => commitsDialog(bucketText(unit, b.start), b.commits) : null };
  });
  return interactive(chart, marks);
}

/** A grid of squares, darker for more commits. */
function heat(width, cells, { cols, left, top, label, colText, name, max = 17 }) {
  const size = Math.min(max, (width - left - 2) / cols);
  const height = top + size * 7 + 2;
  const most = Math.max(1, ...cells.map((c) => c.commits.length));
  const chart = shape('svg', 'chart', { width: Math.min(width, left + size * cols + 2), height, role: 'group', 'aria-label': `${label}. Use the arrow keys to read each value.` });
  for (const i of [0, 2, 4, 6]) chart.append(shape('text', 'axis', { x: 0, y: top + size * (i + 0.5) + 4 }, WEEK[i]));
  let free = 0;
  for (let c = 0; c < cols; c++) {
    const text = colText(c);
    if (text && left + c * size >= free) { chart.append(shape('text', 'axis', { x: left + c * size, y: 11 }, text)); free = left + c * size + 34; }
  }
  const marks = cells.map((c) => {
    const [x, y] = [left + c.col * size, top + c.row * size];
    const cell = shape('rect', `cell l${stats.level(c.commits.length, most)}`, { x: x + 1, y: y + 1, width: size - 2, height: size - 2, rx: 3 });
    const hit = shape('rect', 'hit', { x, y, width: size, height: size });
    chart.append(cell, hit);
    return { hit, lit: [cell], name: name(c), rows: [[num(c.commits.length), c.commits.length === 1 ? 'commit' : 'commits']], open: c.commits.length ? () => commitsDialog(name(c), c.commits) : null };
  });
  return interactive(chart, marks, cells[1]?.col === cells[0]?.col ? 1 : cols);
}
const heatKey = () => h('p', { class: 'soft small heat-key' }, 'Fewer', shape('svg', '', { width: 80, height: 14, 'aria-hidden': 'true' }, ...[0, 1, 2, 3, 4].map((l) => shape('rect', `cell l${l}`, { x: l * 16 + 1, y: 1, width: 12, height: 12, rx: 3 }))), 'More');

/** Horizontal bars with the name on the left and the number at the end. */
function bars(rows) {
  const most = Math.max(1, ...rows.map((r) => r.value));
  return h('div', { class: 'bars' }, rows.map((r) => {
    const fill = h('span', { class: 'fill' });
    fill.style.width = `${Math.max(1, (r.value / most) * 100)}%`;
    const el = h('button', { type: 'button', class: 'bar-row', 'aria-label': `${r.name}: ${r.tip.map((t) => t.slice(0, 2).join(' ')).join(', ')}`, onclick: () => { tip.hidden = true; r.open(); } },
      h('span', { class: `name${r.path ? ' path' : ''}` }, r.icon, h('span', { class: 'clip' }, h('bdi', {}, r.name))), h('span', { class: 'track' }, fill, h('span', { class: 'value' }, compact(r.value))));
    const on = () => showTip(fill.getBoundingClientRect(), r.name, r.tip);
    const off = () => { tip.hidden = true; };
    el.addEventListener('pointerenter', on); el.addEventListener('focus', on);
    el.addEventListener('pointerleave', off); el.addEventListener('blur', off);
    return el;
  }));
}

/** A chart with a title and a button that shows the same numbers as a table. */
function card(id, name, text, draw, heads, rows, wide) {
  const table = I.tables.has(id);
  const body = h('div', { class: 'plot' });
  const el = h('section', { class: `card${wide ? ' wide' : ''}`, 'aria-label': name }, h('div', { class: 'files-head' }, h('h2', { class: 'grow' }, name),
    h('button', { type: 'button', class: 'quiet tiny', 'aria-pressed': String(table), 'aria-label': `${name}: show as ${table ? 'chart' : 'table'}`, onclick: () => { I.tables[table ? 'delete' : 'add'](id); drawInsights(); } }, table ? 'Chart' : 'Table')),
  h('p', { class: 'soft small' }, text), body);
  el.fill = () => {
    if (!body.clientWidth) return; // not on screen: drawn when it comes back
    if (!table) { body.replaceChildren(...[draw(body.clientWidth)].flat()); return; }
    body.replaceChildren(h('div', { class: 'scroll', tabindex: 0 }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows().map((r) => h('tr', {}, r.map((v) => h('td', { class: typeof v === 'number' ? 'n' : '' }, typeof v === 'number' ? num(v) : v))))))));
  };
  return el;
}

function commitsDialog(name, commits) {
  const go = (hash) => { close(); setView('graph'); jump(hash).catch((e) => toast(e.message, true)); };
  show(name, h('p', { class: 'soft' }, `${plural(commits.length, 'commit')}. Choose one to see it in the graph.`),
    h('div', { class: 'scroll tall' }, commits.slice(0, 500).map((c) => h('button', { type: 'button', class: 'pick-commit', onclick: () => go(c.hash) }, h('span', { class: 'clip grow' }, c.subject || '(no message)'), h('span', { class: 'soft small' }, `${c.name}, ${when(c.date)}`)))),
    commits.length > 500 ? h('p', { class: 'soft small' }, 'Only the latest 500 are listed.') : null, h('footer', {}, cancel('Close')));
}

/** Read the numbers again when the project has new commits. */
async function loadInsights() {
  if (!H.repo || !H.data || I.loading) return;
  const key = JSON.stringify([H.repo, H.data.head, H.data.refs.map((r) => [r.ref, r.hash])]);
  if (key === I.key) { drawInsights(); return; }
  if (I.repo !== H.repo) { I.data = null; I.email = ''; I.days = 365; }
  I.repo = H.repo;
  I.loading = true;
  drawInsights();
  try {
    const d = await call('insightsProject', I.repo);
    d.commits.forEach((c) => { c.email = c.email.toLowerCase(); c.day = c.date.slice(0, 10); c.hour = Number(c.date.slice(11, 13)); c.files = c.files.map((f) => d.paths[f]); });
    if (!I.data && d.commits.length && !stats.slice(d.commits, { today: today(), days: I.days }).list.length) I.days = 0; // an old project: show all of it
    I.data = d;
    I.key = key;
  } finally { I.loading = false; }
  if (I.repo !== H.repo) { await loadInsights(); return; }
  drawInsights();
}

let cards = [];
let drawnWidth = 0;
function drawInsights() {
  if (H.view !== 'insights') return;
  tip.hidden = true;
  insightsRoot.classList.toggle('busy', I.loading);
  if (!I.data) { insightsRoot.replaceChildren(h('p', { class: 'soft h-empty' }, 'Reading the whole history. A big project can take a minute.')); return; }
  if (!I.data.commits.length) { insightsRoot.replaceChildren(empty('No commits yet', 'Make your first commit, and the charts fill up from there.')); return; }
  const all = stats.people(I.data.commits);
  const cut = stats.slice(I.data.commits, { today: today(), days: I.days, email: I.email });
  const { list } = cut;
  const choose = (label, value, options, change) => {
    const el = h('select', { class: 'fit', 'aria-label': label }, options.map(([v, t]) => h('option', { value: v }, t)));
    el.value = value;
    el.addEventListener('change', () => { change(el.value); drawInsights(); insightsRoot.querySelector(`[aria-label="${label}"]`)?.focus(); });
    return el;
  };
  const filters = h('div', { class: 'bar' }, choose('Time', String(I.days), RANGES, (v) => { I.days = Number(v); }),
    choose('Person', I.email, [['', 'Everyone'], ...all.slice(0, 200).map((p) => [p.email, `${p.name} (${p.email})`])], (v) => { I.email = v; }),
    I.data.cut ? h('span', { class: 'soft small' }, `Counting the latest ${num(I.data.commits.length)} commits.`) : null);
  const by = stats.buckets(cut);
  const who = stats.people(list);
  const files = stats.files(list);
  const cal = stats.calendar(cut);
  const sum = (k) => list.reduce((n, c) => n + c[k], 0);
  const tile = (value, name) => h('div', { class: 'tile' }, h('p', { class: 'soft small' }, name), h('strong', {}, value));
  const tiles = h('div', { class: 'tiles' }, tile(compact(list.length), 'Commits'), tile(compact(who.length), who.length === 1 ? 'Person' : 'People'), tile(compact(new Set(list.map((c) => c.day)).size), 'Days with commits'),
    tile(compact(files.length), 'Files changed'), tile(compact(sum('add')), 'Lines added'), tile(compact(sum('del')), 'Lines removed'));
  const none = !list.length;
  const months = new Map();
  cal.days.forEach((d) => { if (!months.has(d.day.slice(0, 7))) months.set(d.day.slice(0, 7), d); });
  const monthAt = new Map([...months.values()].map((d) => [d.row ? d.week + 1 : d.week, dayText(d.day, { month: 'short' })]));
  const clock = stats.clock(list).map((c) => ({ ...c, col: c.hour }));
  const hour = (n) => `${String(n).padStart(2, '0')}:00`;
  const per = { day: 'day', week: 'week', month: 'month', year: 'year' }[by.unit];
  const now = branchNow();
  cards = none ? [] : [
    card('time', `Commits per ${per}`, 'Click a column to see its commits.', (w) => columns(w, by, [{ name: 'commits', cls: 's1', sign: 1, value: (b) => b.commits.length }], `Commits per ${per}`),
      ['Starting', 'Commits'], () => by.items.map((b) => [dayText(b.start), b.commits.length]).reverse(), true),
    card('days', 'Activity calendar', cal.cut ? 'Each square is one day. Showing the last 12 months.' : 'Each square is one day.', (w) => [heat(w, cal.days.map((d) => ({ ...d, col: d.week })), { cols: cal.weeks, left: 34, top: 18, label: 'Activity calendar', colText: (c) => monthAt.get(c), name: (c) => dayText(c.day, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }), max: 20 }), heatKey()],
      ['Day', 'Commits'], () => cal.days.filter((d) => d.commits.length).map((d) => [dayText(d.day), d.commits.length]).reverse(), true),
    card('lines', 'Lines added and removed', 'Tall columns are big changes.', (w) => [columns(w, by, [{ name: 'added', cls: 's1', sign: 1, value: (b) => b.add }, { name: 'removed', cls: 's2', sign: -1, value: (b) => b.del }], `Lines added and removed per ${per}`),
      h('p', { class: 'soft small legend' }, h('span', { class: 'swatch s1' }), 'Added', h('span', { class: 'swatch s2' }), 'Removed')],
    ['Starting', 'Added', 'Removed'], () => by.items.map((b) => [dayText(b.start), b.add, b.del]).reverse()),
    card('clock', 'When work happens', 'Day and hour, in each author’s own time.', (w) => [heat(w, clock, { cols: 24, left: 34, top: 18, label: 'Commits by weekday and hour', colText: (c) => (c % 6 ? '' : hour(c)), name: (c) => `${WEEK[c.row]} ${hour(c.hour)}`, max: 26 }), heatKey()],
      ['Day', 'Hour', 'Commits'], () => clock.filter((c) => c.commits.length).map((c) => [WEEK[c.row], hour(c.hour), c.commits.length])),
    card('people', 'People', 'Click a person to see only their work.', () => bars(who.slice(0, 10).map((p) => ({ name: p.name, icon: accountOf(p.email) ? hat(accountOf(p.email).color) : null, value: p.commits.length,
      tip: [[num(p.commits.length), 'commits'], [num(p.add), 'lines added'], [num(p.del), 'lines removed'], [p.email, '']], open: () => { I.email = I.email ? '' : p.email; drawInsights(); } }))),
    ['Name', 'Email', 'Commits', 'Added', 'Removed'], () => who.map((p) => [p.name, p.email, p.commits.length, p.add, p.del])),
    card('files', 'Most changed files', 'Click a file to see its history.', () => bars(files.slice(0, 10).map((f) => ({ name: f.name, path: true, value: f.commits.length, tip: [[num(f.commits.length), 'commits']], open: () => fileDialog(f.name).catch((e) => toast(e.message, true)) }))),
      ['File', 'Commits'], () => files.slice(0, 500).map((f) => [f.name, f.commits.length])),
  ];
  const branchCard = I.data.branches.length ? card('branches', 'Branches', `Commits each branch has that ${now?.name || 'this version'} does not, and the other way round. Not affected by the choices above.`, () => branchBars(I.data.branches, now),
    ['Branch', 'Only on it', 'It is missing', 'Last commit'], () => I.data.branches.map((b) => [b.name, b.ahead, b.behind, dayText(b.date.slice(0, 10))]), true) : null;
  if (branchCard) cards.push(branchCard);
  const top = insightsRoot.scrollTop;
  insightsRoot.replaceChildren(filters, ...(none ? [h('p', { class: 'soft h-empty' }, 'No commits here. Choose a longer time or another person.')] : [tiles]), h('div', { class: 'cards-grid' }, cards));
  drawnWidth = insightsRoot.clientWidth;
  cards.forEach((c) => c.fill());
  insightsRoot.scrollTop = top;
}

function branchBars(list, now) {
  const most = Math.max(1, ...list.flatMap((b) => [b.ahead, b.behind]));
  const half = (n, cls) => { const f = h('span', { class: `fill ${cls}` }); f.style.width = `calc((100% - 52px) * ${n / most})`; return h('span', { class: `half ${cls}` }, n ? f : null, h('span', { class: 'value' }, num(n))); };
  return [h('div', { class: 'bars' }, list.map((b) => h('button', { type: 'button', class: 'bar-row two', 'aria-label': `${b.name}: ${b.ahead} commits only on it, missing ${b.behind}. Compare.`, onclick: () => compareDialog(now?.ref || H.data.head, b.ref).catch((e) => toast(e.message, true)) },
    h('span', { class: 'name' }, h('span', { class: 'clip', title: b.name }, b.name)), half(b.behind, 's2'), half(b.ahead, 's1')))),
  h('p', { class: 'soft small legend' }, h('span', { class: 'swatch s2' }), 'Missing from the branch', h('span', { class: 'swatch s1' }), 'Only on the branch')];
}

let resizing;
new ResizeObserver(() => {
  if (H.view !== 'insights' || !cards.length || !insightsRoot.clientWidth || Math.abs(insightsRoot.clientWidth - drawnWidth) < 4) return;
  clearTimeout(resizing);
  resizing = setTimeout(() => { drawnWidth = insightsRoot.clientWidth; tip.hidden = true; cards.forEach((c) => c.fill()); }, 80);
}).observe(insightsRoot);
insightsRoot.addEventListener('scroll', () => { tip.hidden = true; });
insightsRoot.hidden = true;
historyRoot.append(ui.bar, ui.alert, mainArea, insightsRoot);
