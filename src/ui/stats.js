'use strict';
// Turns a list of commits into chart numbers. No drawing here, so it can be tested on its own.
// Days are "2026-12-29" strings in the author's own time zone, so nobody's evening moves to the next day.
const DAY = 86400000;
const toMs = (day) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => toDay(toMs(day) + n * DAY);
/** Monday of that week. */
const weekOf = (day) => addDays(day, -((new Date(toMs(day)).getUTCDay() + 6) % 7));

/** The commits of the last `days` days (0 = all), by one person when an email is given. */
function slice(commits, { today, days = 0, email = '' }) {
  const from = days ? addDays(today, 1 - days) : '';
  const list = commits.filter((c) => (!from || (c.day >= from && c.day <= today)) && (!email || c.email === email));
  let first = from;
  let last = today;
  if (!days) {
    first = today;
    for (const c of list) { if (c.day < first) first = c.day; if (c.day > last) last = c.day; }
  }
  return { list, from: first, to: last };
}

/** Equal steps of time with nothing skipped, so a quiet month shows as a gap. */
function buckets({ list, from, to }) {
  const span = (toMs(to) - toMs(from)) / DAY + 1;
  const unit = span <= 45 ? 'day' : span <= 400 ? 'week' : span <= 366 * 12 ? 'month' : 'year';
  const key = { day: (d) => d, week: weekOf, month: (d) => `${d.slice(0, 7)}-01`, year: (d) => `${d.slice(0, 4)}-01-01` }[unit];
  const next = (d) => {
    if (unit === 'day' || unit === 'week') return addDays(d, unit === 'day' ? 1 : 7);
    const [y, m] = d.split('-').map(Number);
    return unit === 'year' ? `${String(y + 1).padStart(4, '0')}-01-01` : toDay(Date.UTC(y, m, 1));
  };
  const map = new Map();
  for (let d = key(from); d <= to; d = next(d)) map.set(d, { start: d, commits: [], add: 0, del: 0 });
  for (const c of list) {
    const b = map.get(key(c.day));
    b.commits.push(c); b.add += c.add; b.del += c.del;
  }
  return { unit, items: [...map.values()] };
}

/** Whole weeks, Monday first; at most the last 53. */
function calendar({ list, from, to }) {
  const lastWeek = weekOf(to);
  let start = weekOf(from);
  const cut = start < addDays(lastWeek, -52 * 7);
  if (cut) start = addDays(lastWeek, -52 * 7);
  const days = new Map();
  for (let d = start; d <= to; d = addDays(d, 1)) if (d >= from) days.set(d, []);
  for (const c of list) days.get(c.day)?.push(c);
  return { start, cut, weeks: (toMs(lastWeek) - toMs(start)) / DAY / 7 + 1, days: [...days].map(([day, commits]) => ({ day, commits, week: Math.floor((toMs(day) - toMs(start)) / DAY / 7), row: ((toMs(day) - toMs(start)) / DAY) % 7 })) };
}

/** 7 days x 24 hours, Monday first. */
function clock(list) {
  const cells = Array.from({ length: 168 }, (_, i) => ({ row: Math.floor(i / 24), hour: i % 24, commits: [] }));
  for (const c of list) cells[((new Date(toMs(c.day)).getUTCDay() + 6) % 7) * 24 + c.hour].commits.push(c);
  return cells;
}

const biggest = (map) => [...map.values()].sort((a, b) => b.commits.length - a.commits.length || (a.name < b.name ? -1 : 1));
function people(list) {
  const map = new Map();
  for (const c of list) {
    if (!map.has(c.email)) map.set(c.email, { email: c.email, name: c.name, commits: [], add: 0, del: 0 });
    const p = map.get(c.email);
    p.commits.push(c); p.add += c.add; p.del += c.del;
  }
  return biggest(map);
}
function files(list) {
  const map = new Map();
  for (const c of list) {
    for (const name of c.files) {
      if (!map.has(name)) map.set(name, { name, commits: [] });
      map.get(name).commits.push(c);
    }
  }
  return biggest(map);
}

/** 0 for none, then 1 to 4 for how close n is to the most. */
const level = (n, most) => (n ? Math.min(4, Math.ceil((n / most) * 4)) : 0);
/** Whole, round axis steps from 0 to at least `most`. */
function ticks(most) {
  const rough = Math.max(1, most) / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * size).find((n) => n >= rough));
  return Array.from({ length: Math.ceil(Math.max(1, most) / step) + 1 }, (_, i) => i * step);
}

const stats = { slice, buckets, calendar, clock, people, files, level, ticks, addDays };
if (typeof module !== 'undefined') module.exports = stats;
