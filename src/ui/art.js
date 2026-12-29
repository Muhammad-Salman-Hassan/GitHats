'use strict';
// Every drawing in the app. Colours come from CSS, so each hat follows its account and the theme.
// Classes: a = main colour, b = darker trim, c = light detail.
const HATS = {
  teal: { name: 'Cap', art: [
    ['path', 'a', { d: 'M17 53C16 27 30 11 50 11s33 16 32 42z' }], ['path', 'b', { d: 'M42 47h43c9 0 14 4 14 8 0 3-4 5-9 5H38z' }],
    ['circle', 'b', { cx: 50, cy: 10, r: 4 }], ['path', 'line', { d: 'M50 13c-9 9-13 22-12 35' }]] },
  violet: { name: 'Beanie', art: [
    ['circle', 'c', { cx: 50, cy: 11, r: 10 }], ['path', 'a', { d: 'M19 50c0-25 12-34 31-34s31 9 31 34z' }],
    ['path', 'line', { d: 'M36 20c-4 8-5 15-5 24M50 17v27M64 20c4 8 5 15 5 24' }], ['rect', 'b', { x: 13, y: 43, width: 74, height: 18, rx: 9 }]] },
  amber: { name: 'Cowboy', art: [
    ['path', 'a', { d: 'M25 52c0-20 4-43 13-43 5 0 7 5 12 5s7-5 12-5c9 0 13 23 13 43z' }], ['path', 'c', { d: 'M25.500 42h49l.5 9h-50z' }],
    ['path', 'b', { d: 'M1 40c9 9 24 9 49 9s40 0 49-9c-1 14-18 22-49 22S2 54 1 40z' }]] },
  rose: { name: 'Top hat', art: [
    ['path', 'a', { d: 'M28 53 23 9c0-3 12-5 27-5s27 2 27 5l-5 44z' }], ['path', 'c', { d: 'M26.500 40h47l-1.300 12H27.800z' }],
    ['rect', 'b', { x: 9, y: 50, width: 82, height: 11, rx: 5.500 }]] },
  blue: { name: 'Beret', art: [
    ['path', 'b', { d: 'M49 4h5l1 12h-7z' }], ['path', 'a', { d: 'M8 42C5 25 24 12 51 12s46 12 42 27c-3 10-17 15-43 15S10 51 8 42z' }],
    ['path', 'line', { d: 'M22 32c5-7 14-11 24-12' }], ['path', 'b', { d: 'M20 50c17 5 43 5 60 0l-3 9c-15 4-39 4-54 0z' }]] },
  green: { name: 'Bucket hat', art: [
    ['path', 'a', { d: 'M28 38 34 14c1-4 7-6 16-6s15 2 16 6l6 24z' }], ['path', 'c', { d: 'M29 30h42l2 8H27z' }],
    ['path', 'b', { d: 'M27 37h46l18 18c-9 8-73 8-82 0z' }], ['path', 'line', { d: 'M22 51c17 4 39 4 56 0' }]] },
};
const ICONS = {
  accounts: 'M3 17h18M6 17c0-7 2-10 6-10s6 3 6 10',
  folders: 'M3 7c0-1 1-2 2-2h4l2 3h8c1 0 2 1 2 2v7c0 1-1 2-2 2H5c-1 0-2-1-2-2z',
  repos: 'M7 8v8M7 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 0c0 5-10 3-10 8',
  history: 'M7 9v6M7 9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zm0 11a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM17 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9.500 6.500c4 0 5 1 6 3m0 5c-1 2-2 3-6 3',
  settings: 'M4 7h9m5 0h2M4 17h2m5 0h9M15.500 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zm-7 10a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
};

function svg(viewBox, cls, shapes) {
  const make = (tag, props) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
    return el;
  };
  const root = make('svg', { viewBox, class: cls, 'aria-hidden': 'true' });
  root.append(...shapes.map(([tag, c, props]) => make(tag, { class: c, ...props })));
  return root;
}
const hat = (color) => svg('0 0 100 64', `hat c-${color}`, HATS[color].art);
const icon = (name) => svg('0 0 24 24', 'icon', [['path', 'stroke', { d: ICONS[name] }]]);
