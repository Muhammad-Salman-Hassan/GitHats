'use strict';

const RANGE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
/** Only plain edits can be split: not new, deleted, renamed or binary files. */
const canSplit = (text) => /^@@ /m.test(text) && !/^(new file|deleted file|old mode|new mode|rename |copy |similarity |Binary )/m.test(text.slice(0, text.search(/^@@ /m)));

/**
 * Keep only the chosen changed lines of a one-file diff.
 * chosen: line numbers in `text`, from 0. reverse: the patch will be applied
 * with -R, so the new side is the one that must stay exact.
 */
function pickLines(text, chosen, reverse) {
  if (!canSplit(text)) throw new Error('This file can only be added or removed as a whole.');
  if (text.includes('\uFFFD')) throw new Error('This file is not saved as UTF-8, so add or remove it as a whole.');
  const want = new Set(chosen);
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const first = lines.findIndex((l) => l.startsWith('@@ '));
  const out = lines.slice(0, first);
  let shift = 0; // how far earlier kept changes moved the other side
  let kept = 0;
  for (let i = first; i < lines.length;) {
    const m = RANGE.exec(lines[i]);
    if (!m) throw new Error('This change could not be read.');
    let end = i + 1;
    while (end < lines.length && !lines[end].startsWith('@@ ')) end++;
    const body = lines.slice(i + 1, end).map((l, n) => ({ l, on: want.has(i + 1 + n) }));
    const changes = body.filter(({ l }) => l[0] === '+' || l[0] === '-');
    const on = changes.filter((c) => c.on).length;
    if (on && on < changes.length && body.some(({ l }) => l[0] === '\\')) {
      throw new Error('The end of this file has no line break, so choose all or none of the last section.');
    }
    if (on) {
      const drop = reverse ? '-' : '+';
      const hunk = [];
      let [before, after] = [0, 0];
      for (const { l, on: keep } of body) {
        const change = l[0] === '+' || l[0] === '-';
        if (change && !keep && l[0] === drop) continue;
        const line = change && !keep ? ` ${l.slice(1)}` : l;
        hunk.push(line);
        if (line[0] === ' ' || line[0] === '-') before++;
        if (line[0] === ' ' || line[0] === '+') after++;
      }
      const [start, count] = reverse ? [Number(m[3]), m[4]] : [Number(m[1]), m[2]];
      const at = count === '0' ? start : start - 1; // lines that come before this part
      const [a, b] = reverse ? [at - shift, at] : [at, at + shift];
      out.push(`@@ -${before ? a + 1 : a},${before} +${after ? b + 1 : b},${after} @@`, ...hunk);
      shift += after - before;
      kept += on;
    }
    i = end;
  }
  if (!kept) throw new Error('Choose at least one changed line.');
  return `${out.join('\n')}\n`;
}

module.exports = { pickLines, canSplit };
