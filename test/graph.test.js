'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { layoutGraph } = require('../src/ui/graph');
const C = (hash, ...parents) => ({ hash, parents });

/** Follow the pieces from a commit downwards and list the commits its lines reach. */
function reached(commits, rows, from) {
  let cols = new Set(rows[from].pieces.filter((p) => p[2] === 1 && p[0] === rows[from].col).map((p) => p[1]));
  const out = new Set();
  for (let r = from + 1; r < rows.length && cols.size; r++) {
    const next = new Set();
    for (const c of cols) for (const p of rows[r].pieces.filter((x) => x[2] === 0 && x[0] === c)) {
      if (p[1] === rows[r].col) out.add(commits[r].hash);
      else next.add(c);
    }
    cols = next;
  }
  return [...out].sort();
}

test('a straight history stays in one column', () => {
  const rows = layoutGraph([C('c', 'b'), C('b', 'a'), C('a')]);
  assert.deepEqual(rows.map((r) => [r.col, r.width]), [[0, 1], [0, 1], [0, 1]]);
  assert.equal(rows[2].pieces.length, 1);
});

test('a branch and its merge use a second column, then give it back', () => {
  const commits = [C('m', 'b', 'f'), C('f', 'a'), C('b', 'a'), C('a', 'r'), C('r')];
  const rows = layoutGraph(commits);
  assert.deepEqual(rows.map((r) => r.col), [0, 1, 0, 0, 0]);
  assert.equal(rows[4].width, 1);
});

test('every line leads from a commit to exactly its parents', () => {
  // A repeatable made-up history with many branches, merges and separate roots.
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const n = 400;
  const commits = Array.from({ length: n }, (_, i) => {
    const count = i > n - 3 ? 0 : [1, 1, 1, 2, 2, 3, 0][random(7)];
    return C(`c${i}`, ...new Set(Array.from({ length: count }, () => `c${Math.min(n - 1, i + 1 + random(12))}`)));
  });
  const rows = layoutGraph(commits);
  commits.forEach((c, i) => assert.deepEqual(reached(commits, rows, i), [...c.parents].sort(), c.hash));
});
