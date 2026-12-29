'use strict';
// Works out where each commit and line goes. No drawing here, so it can be tested on its own.

/**
 * commits: newest first, each { hash, parents }.
 * Returns one row per commit: its column, colour, and the line pieces that cross
 * the row. A piece is [fromColumn, toColumn, half, colour]; half 0 is the top of
 * the row, half 1 the bottom.
 */
function layoutGraph(commits) {
  let lanes = []; // each open lane waits for one commit: { hash, color } or null
  let nextColor = 0;
  const open = (hash) => {
    let i = lanes.findIndex((l) => !l);
    if (i < 0) i = lanes.length;
    lanes[i] = { hash, color: nextColor++ % 6 };
    return i;
  };
  return commits.map(({ hash, parents }) => {
    const pieces = [];
    let col = lanes.findIndex((l) => l?.hash === hash);
    const isTip = col < 0;
    if (isTip) col = open(hash);
    const { color } = lanes[col];
    lanes.forEach((l, i) => {
      if (!l || (isTip && i === col)) return;
      if (l.hash === hash) pieces.push([i, col, 0, l.color]);
      else pieces.push([i, i, 0, l.color], [i, i, 1, l.color]);
    });
    lanes = lanes.map((l) => (l?.hash === hash ? null : l));
    parents.forEach((parent, n) => {
      let to = lanes.findIndex((l) => l?.hash === parent);
      // The first parent carries on in the same column, so a branch stays straight.
      if (n === 0) {
        lanes[col] = { hash: parent, color };
        to = col;
      } else if (to < 0) to = open(parent);
      pieces.push([col, to, 1, n === 0 ? color : lanes[to].color]);
    });
    while (lanes.length && !lanes.at(-1)) lanes.pop();
    return { col, color, pieces, width: Math.max(col, ...pieces.map((p) => Math.max(p[0], p[1]))) + 1 };
  });
}

if (typeof module !== 'undefined') module.exports = { layoutGraph };
