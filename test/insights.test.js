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

const history = require('../src/core/history');
let r;
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(r, name)), { recursive: true }); fs.writeFileSync(path.join(r, name), text); };
const act = (name, args) => history.act(r, name, args);
const save = async (name, text, message) => { write(name, text); await act('stage', { files: [name] }); await act('commit', { message }); return git('-C', r, 'rev-parse', 'HEAD'); };
const subjects = async () => (await history.read(r)).commits.map((c) => c.subject);
beforeEach(async () => {
  await app.switchTo(await app.addAccount(work));
  r = path.join(box.root, 'proj');
  fs.mkdirSync(r);
  assert.equal((await history.open(r)).notRepo, true);
  await history.init(r);
  r = (await history.open(r)).path;
});

const insights = require('../src/core/insights');
const stats = require('../src/ui/stats');
const { pickLines } = require('../src/core/patch');
const read = (name) => fs.readFileSync(path.join(r, name), 'utf8');

test('overview counts lines and files, through renames and odd names', async () => {
  assert.deepEqual((await insights.overview(r)).commits, []);
  await save('dir/a\tb é.txt'.replace('\t', ' '), '1\n2\n3\n', 'one');
  git('-C', r, 'mv', 'dir/a b é.txt', 'c.txt');
  await act('commit', { message: 'move' });
  await act('branch', { name: 'side' });
  await save('d.txt', 'x\n', 'side work');
  await act('switch', { ref: 'refs/heads/main' });
  await save('c.txt', '1\n3\n', 'cut');
  const o = await insights.overview(r);
  const by = (s) => o.commits.find((c) => c.subject === s);
  assert.deepEqual([by('one').add, by('one').del, o.paths[by('one').files[0]]], [3, 0, 'dir/a b é.txt']);
  assert.deepEqual([by('move').add, by('move').del, o.paths[by('move').files[0]]], [0, 0, 'c.txt']);
  assert.deepEqual([by('cut').add, by('cut').del], [0, 1]);
  assert.deepEqual(o.branches.map((b) => [b.name, b.ahead, b.behind]), [['side', 1, 1]]);
  await act('commit', { message: 'cut again', amend: true });
  assert.ok((await insights.overview(r)).commits.some((c) => c.subject === 'cut again'), 'the saved answer was refreshed');
  const log = await insights.fileLog(r, 'c.txt');
  assert.deepEqual(log.map((c) => [c.subject, c.type, c.path]), [['cut again', 'changed', 'c.txt'], ['move', 'renamed', 'c.txt'], ['one', 'new', 'dir/a b é.txt']]);
  assert.match((await history.diff(r, log[0].hash, log[0])).text, /^-2$/m);
  const who = await insights.blame(r, 'c.txt');
  assert.deepEqual(who.lines.map((l) => [l.text, who.commits[l.hash].subject]), [['1', 'one'], ['3', 'one']]);
  const cmp = await insights.compare(r, 'refs/heads/main', 'refs/heads/side');
  assert.deepEqual([cmp.ahead.map((c) => c.subject), cmp.behind.map((c) => c.subject), cmp.files.map((f) => f.path)], [['side work'], ['cut again'], ['d.txt']]);
  assert.match((await history.diff(r, { base: cmp.base, head: cmp.head }, cmp.files[0])).text, /^\+x$/m);
  await act('restoreFile', { hash: by('move').hash, files: ['c.txt'] });
  assert.equal(read('c.txt').replace(/\r/g, ''), '1\n2\n3\n');
});

test('add and remove single lines, in the right place among repeated text', async () => {
  const old = Array(40).fill('same').join('\n') + '\n';
  await save('a.txt', old, 'base');
  const lines = old.split('\n');
  lines.splice(30, 0, 'B1', 'B2');
  lines.splice(5, 0, 'A1', 'A2', 'A3');
  write('a.txt', lines.join('\n'));
  const d = await history.diff(r, 'unstaged', { path: 'a.txt' });
  assert.equal(d.split, true);
  const at = (text, word) => text.split('\n').findIndex((l) => l.slice(1) === word);
  await act('pickLines', { where: 'unstaged', path: 'a.txt', text: d.text, lines: [at(d.text, 'A2'), at(d.text, 'B1')] });
  const index = () => git('-C', r, 'show', ':a.txt').split('\n');
  // Only the chosen lines, each after the same number of old lines as in the file.
  assert.deepEqual([index().indexOf('A2'), index().indexOf('B1'), index().length], [5, 31, 42]);
  await assert.rejects(act('pickLines', { where: 'unstaged', path: 'a.txt', text: d.text, lines: [6] }), /changed since/);
  const s = await history.diff(r, 'staged', { path: 'a.txt' });
  await act('pickLines', { where: 'staged', path: 'a.txt', text: s.text, lines: [at(s.text, 'A2')] });
  assert.deepEqual([index().indexOf('A2'), index().indexOf('B1'), index().length], [-1, 30, 41]);
  assert.ok(read('a.txt').includes('A3'), 'the file itself is untouched');
});

test('any choice of lines gives the same result as editing by hand', () => {
  // A made-up file pair, checked against a simple stand-in for git apply.
  let seed = 3;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % n; };
  for (let round = 0; round < 40; round++) {
    const a = Array.from({ length: 30 }, () => 'xyz'[random(3)]);
    const b = a.flatMap((l) => [[l], [l], [l], [l], [], [l, 'new'], ['other']][random(7)]);
    if (a.join() === b.join()) continue;
    fs.writeFileSync(path.join(box.root, 'a'), a.join('\n') + '\n');
    fs.writeFileSync(path.join(box.root, 'b'), b.join('\n') + '\n');
    let text;
    try { git('-C', box.root, 'diff', '--no-index', 'a', 'b'); } catch (e) { text = e.stdout; }
    const lines = text.split('\n');
    const from = lines.findIndex((l) => l.startsWith('@@'));
    const changed = lines.map((l, i) => i).filter((i) => i > from && /^[+-]/.test(lines[i]));
    const chosen = changed.filter(() => random(2));
    if (!chosen.length) continue;
    for (const reverse of [false, true]) {
      const expect = [];
      const source = reverse ? b : a;
      let p = 0;
      for (let i = from; i < lines.length - 1; i++) {
        const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(lines[i]);
        if (m) { const [st, n] = reverse ? [m[3], m[4]] : [m[1], m[2]]; const to = n === '0' ? Number(st) : st - 1; while (p < to) expect.push(source[p++]); continue; }
        const [sign, l] = [lines[i][0], lines[i].slice(1)];
        const gone = reverse ? '+' : '-';
        if (sign === ' ' || (sign === gone && !chosen.includes(i))) { expect.push(source[p++]); } else if (sign === gone) p++; else if (chosen.includes(i)) expect.push(l);
      }
      while (p < source.length) expect.push(source[p++]);
      const work = path.join(box.root, 'w');
      fs.rmSync(work, { recursive: true, force: true });
      fs.mkdirSync(work);
      fs.writeFileSync(path.join(work, 'f'), source.join('\n') + '\n');
      const patch = pickLines(text, chosen, reverse).replace(/^diff .*\n/m, '').replace(/^index .*\n/m, '').replace(/^--- .*/m, '--- a/f').replace(/^\+\+\+ .*/m, '+++ b/f');
      execFileSync('git', ['apply', ...(reverse ? ['-R'] : []), '-'], { cwd: work, input: patch, env: { ...process.env, GIT_CEILING_DIRECTORIES: box.root } });
      assert.deepEqual(fs.readFileSync(path.join(work, 'f'), 'utf8').replace(/\r/g, '').trimEnd().split('\n'), expect, `round ${round} reverse ${reverse}`);
    }
  }
});

test('files without a final line break are never split wrongly', async () => {
  await save('a.txt', 'a', 'base');
  write('a.txt', 'a\nb');
  const d = await history.diff(r, 'unstaged', { path: 'a.txt' });
  const plus = d.text.split('\n').findIndex((l) => l === '+b');
  await assert.rejects(act('pickLines', { where: 'unstaged', path: 'a.txt', text: d.text, lines: [plus] }), /all or none/);
});

test('tidy: reorder, rename, join and drop', async () => {
  const one = await save('a.txt', '1', 'one');
  const two = await save('b.txt', '2', 'two');
  const three = await save('c.txt', '3', 'three\n\n# detail');
  const four = await save('d.txt', '4', 'four');
  write('a.txt', 'not committed');
  assert.deepEqual((await insights.tidyList(r, two)).map((c) => c.hash), [two, three, four]);
  const old = (await history.read(r)).head;
  assert.deepEqual(await act('tidy', { steps: [{ hash: four, action: 'pick', message: "It's #4" }, { hash: three, action: 'join' }, { hash: two, action: 'drop' }] }), { ok: true });
  assert.deepEqual(await subjects(), ["It's #4", 'one']);
  const d = await history.read(r);
  assert.equal((await history.commit(r, d.head)).message, "It's #4\n\nthree\n\n# detail");
  assert.deepEqual((await history.commit(r, d.head)).files.map((f) => f.path), ['c.txt', 'd.txt']);
  assert.equal(read('a.txt'), 'not committed');
  assert.ok((await insights.recent(r)).some((x) => x.hash === old), 'the old commits can still be found');
  // From the very first commit.
  await act('tidy', { steps: [{ hash: one, action: 'pick', message: 'Start' }, { hash: d.head, action: 'pick' }] });
  assert.deepEqual(await subjects(), ["It's #4", 'Start']);
  await assert.rejects(act('tidy', { steps: [{ hash: one, action: 'pick' }] }), /not on the branch|changed since/);
  await assert.rejects(act('tidy', { steps: [{ hash: (await history.read(r)).head, action: 'drop' }] }), /at least one/);
});

test('tidy stops on a conflict and can be undone or finished', async () => {
  await save('a.txt', 'base\n', 'base');
  const two = await save('a.txt', 'two\n', 'two');
  const three = await save('a.txt', 'three\n', 'three');
  const steps = [{ hash: three, action: 'pick', message: 'now first' }, { hash: two, action: 'pick' }];
  assert.deepEqual(await act('tidy', { steps }), { conflict: 1 });
  await act('abort');
  assert.equal((await history.read(r)).head, three);
  await act('tidy', { steps });
  for (let i = 0; i < 2 && (await history.read(r)).pending; i++) {
    write('a.txt', `fixed ${i}\n`);
    await act('stage', { files: ['a.txt'] });
    await act('continue');
  }
  assert.deepEqual(await subjects(), ['two', 'now first', 'base']);
});

test('tidy refuses to flatten a merge', async () => {
  const one = await save('a.txt', '1', 'one');
  await act('branch', { name: 'side' });
  await save('b.txt', '2', 'two');
  await act('switch', { ref: 'refs/heads/main' });
  await save('c.txt', '3', 'three');
  await act('merge', { ref: 'refs/heads/side' });
  await assert.rejects(insights.tidyList(r, one), /merge in between/);
});

const C = (day, hour = 9, email = 'a@x', extra = {}) => ({ day, hour, email, name: email, add: 2, del: 1, files: ['f'], ...extra });
test('chart numbers: every commit is counted once, gaps are kept', () => {
  const list = [C('2026-12-29'), C('2026-12-29', 23), C('2026-12-01'), C('2026-02-28', 0, 'b@x', { files: ['f', 'g'] }), C('2024-02-29')];
  const today = '2026-12-29';
  const total = (b) => b.items.reduce((n, x) => n + x.commits.length, 0);
  for (const [days, unit, count, size] of [[30, 'day', 3, 30], [365, 'week', 4, 53], [0, 'month', 5, 35]]) {
    const b = stats.buckets(stats.slice(list, { today, days }));
    assert.deepEqual([b.unit, total(b), b.items.length], [unit, count, size]);
  }
  assert.equal(stats.slice(list, { today, email: 'b@x' }).list.length, 1);
  const year = stats.calendar(stats.slice(list, { today, days: 365 }));
  assert.deepEqual([year.days.length, year.weeks, year.cut], [365, 53, false]);
  const all = stats.calendar(stats.slice(list, { today }));
  assert.deepEqual([all.weeks, all.cut, Math.max(...all.days.map((d) => d.week))], [53, true, 52]);
  const c = stats.clock(list).filter((x) => x.commits.length); // 29 Dec 2026 is a Tuesday
  assert.deepEqual([c.find((x) => x.hour === 23).row, c.reduce((n, x) => n + x.commits.length, 0)], [1, 5]);
  assert.deepEqual(stats.people(list).map((p) => [p.email, p.commits.length, p.add]), [['a@x', 4, 8], ['b@x', 1, 2]]);
  assert.deepEqual(stats.files(list).map((f) => [f.name, f.commits.length]), [['f', 5], ['g', 1]]);
  assert.deepEqual([stats.ticks(1), stats.ticks(7), stats.ticks(100)], [[0, 1], [0, 5, 10], [0, 50, 100]]);
  assert.deepEqual([0, 1, 25, 26, 100].map((n) => stats.level(n, 100)), [0, 1, 1, 2, 4]);
});
