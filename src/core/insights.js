'use strict';
// Read-only questions about a project's past: chart data, one file's history, comparing, recovering.
const { g, files, READ, refs, existing, hashOf, isHash, between } = require('./history');

const MOST = 10000;
const HEAD = '--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s%x1d';
/** Split `log -z` output made with HEAD into commits and their file fields. */
function records(text) {
  return text.split('\x1e').slice(1).map((r) => {
    const end = r.indexOf('\x1d');
    const [hash, parents, name, email, date, subject] = r.slice(0, end).split('\x1f');
    return { hash, parents: parents ? parents.split(' ') : [], name, email, date, subject, fields: r.slice(end + 1).split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean) };
  }).filter((r) => isHash(r.hash) && r.date);
}
const ALL = ['--branches', '--remotes', '--tags'];
const cache = new Map(); // project -> { key, value }; reading every change is the slow part

/** Every commit with its line counts. Paths are numbered to keep the answer small. */
async function overview(repo) {
  const head = (await g(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { ...READ, okCodes: [0, 1, 128] })).stdout.trim();
  const list = await refs(repo);
  const key = JSON.stringify([head, list.map((r) => [r.ref, r.hash, r.current])]);
  if (cache.get(repo)?.key === key) return cache.get(repo).value;
  if (!head && !list.length) return { commits: [], paths: [], branches: [], cut: false };
  const { stdout } = await g(repo, ['log', '-z', '--no-show-signature', '--numstat', '-M', '--no-ext-diff', '--no-textconv', `--max-count=${MOST}`, HEAD, ...ALL, ...(head ? ['HEAD'] : [])], READ);
  const ids = new Map();
  const id = (p) => { if (!ids.has(p)) ids.set(p, ids.size); return ids.get(p); };
  const commits = records(stdout).map(({ fields, parents, ...c }) => {
    const out = { ...c, merge: parents.length > 1, add: 0, del: 0, files: [] };
    for (let i = 0; i < fields.length; i++) {
      const [add, del, name] = fields[i].split('\t');
      out.add += Number(add) || 0;
      out.del += Number(del) || 0;
      if (name) out.files.push(id(fields[i].slice(add.length + del.length + 2)));
      else { out.files.push(id(fields[i + 2])); i += 2; } // renamed: old name, new name
    }
    return out;
  });
  const value = { commits, paths: [...ids.keys()], branches: await branches(repo, list, head), cut: commits.length >= MOST };
  cache.set(repo, { key, value });
  if (cache.size > 5) cache.delete(cache.keys().next().value);
  return value;
}

/** How far each local branch is from the one in use. */
async function branches(repo, list, head) {
  if (!head) return [];
  const dates = new Map((await g(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%1f%(committerdate:iso-strict)', 'refs/heads'], READ)).stdout.split('\n').filter(Boolean).map((l) => l.split('\x1f')));
  const others = [...dates.keys()].map((ref) => list.find((r) => r.ref === ref)).filter((r) => r && !r.current).slice(0, 30);
  const out = [];
  for (let i = 0; i < others.length; i += 6) {
    out.push(...await Promise.all(others.slice(i, i + 6).map(async (r) => {
      const [behind, ahead] = (await g(repo, ['rev-list', '--left-right', '--count', `${head}...${r.hash}`], READ)).stdout.trim().split(/\s+/).map(Number);
      return { ref: r.ref, name: r.name, ahead, behind, date: dates.get(r.ref) };
    })));
  }
  return out;
}

/** Every commit that changed one file, following it through renames. */
async function fileLog(repo, file) {
  const { stdout } = await files(repo, ['log', '-z', '--follow', '--no-show-signature', '--name-status', '--max-count=500', HEAD], [String(file)], READ);
  return records(stdout).map(({ fields, ...c }) => {
    const [type, a, b] = fields;
    return { ...c, path: b || a || file, from: b ? a : undefined, type: { A: 'new', D: 'deleted', R: 'renamed' }[type?.[0]] || 'changed' };
  });
}

const MOST_LINES = 3000;
/** Who last changed each line of the file, as of the last commit. */
async function blame(repo, file) {
  const { stdout } = await g(repo, ['blame', '--porcelain', 'HEAD', '--', String(file)], READ);
  if (stdout.includes('\0')) throw new Error('This is not a text file.');
  const known = {};
  const lines = [];
  let c;
  for (const l of stdout.split('\n')) {
    if (l[0] === '\t') { if (lines.push({ hash: c.hash, text: l.slice(1) }) >= MOST_LINES) break; continue; }
    const [word] = l.split(' ', 1);
    if (isHash(word)) c = known[word] ||= { hash: word };
    else if (word === 'author') c.name = l.slice(7);
    else if (word === 'author-mail') c.email = l.slice(12).replace(/^<|>$/g, '');
    else if (word === 'author-time') c.date = new Date(Number(l.slice(12)) * 1000).toISOString();
    else if (word === 'summary') c.subject = l.slice(8);
  }
  return { lines, commits: known, cut: lines.length >= MOST_LINES };
}

const point = async (repo, v) => (isHash(v) ? v : (await g(repo, ['rev-parse', `${await existing(repo, v)}^{commit}`], READ)).stdout.trim());
/** What `to` has that `from` does not, and the other way round. */
async function compare(repo, from, to) {
  const [a, b] = [await point(repo, from), await point(repo, to)];
  const base = (await g(repo, ['merge-base', a, b], { ...READ, okCodes: [0, 1] })).stdout.trim().split('\n')[0];
  const only = async (x, y) => records((await g(repo, ['log', '-z', '--no-show-signature', '--max-count=300', HEAD, y, `^${x}`], READ)).stdout).map(({ fields, ...c }) => c);
  const [ahead, behind, list] = await Promise.all([only(a, b), only(b, a), between(repo, base || a, b)]);
  return { base: base || a, head: b, ahead, behind, files: list };
}

/** Where this branch pointer has been, latest first. Lost commits can be found here. */
async function recent(repo) {
  const { stdout, code } = await g(repo, ['log', '-g', '-z', '--no-show-signature', '--max-count=60', '--format=%H%x1f%gs%x1f%s%x1f%cI', 'HEAD', '--'], { ...READ, okCodes: [0, 128] });
  if (code) return [];
  const seen = new Set();
  return stdout.split('\0').filter(Boolean).map((l) => { const [hash, did, subject, date] = l.split('\x1f'); return { hash: hash.trim(), did, subject, date }; })
    .filter((r) => !seen.has(r.hash) && seen.add(r.hash));
}

/** The commits from `hash` up to now, oldest first, if they can be tidied. */
async function tidyList(repo, hash) {
  const inside = (await g(repo, ['merge-base', '--is-ancestor', hashOf(hash), 'HEAD'], { ...READ, okCodes: [0, 1] })).code === 0;
  if (!inside) throw new Error('That commit is not on the branch you are using.');
  const { stdout } = await g(repo, ['log', '-z', '--topo-order', '--no-show-signature', '--max-count=101', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%B', 'HEAD', `^${hash}`], READ);
  const own = await g(repo, ['log', '-1', '-z', '--no-show-signature', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%B', hash], READ);
  const list = (stdout + (stdout ? '\0' : '') + own.stdout).split('\0').filter((l) => l.trim()).map((l) => {
    const [h, parents, name, email, date, message] = l.split('\x1f');
    return { hash: h.trim(), parents: parents ? parents.split(' ') : [], name, email, date, message: message.trim() };
  }).reverse();
  if (list.length > 100) throw new Error('That is more than 100 commits. Start from a newer one.');
  if (list.some((c) => c.parents.length > 1)) throw new Error('There is a merge in between, and tidying would flatten it. Start from a commit after the merge.');
  return list;
}

module.exports = { overview, fileLog, blame, compare, recent, tidyList };
