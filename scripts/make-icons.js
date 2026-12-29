'use strict';
// Draws every icon from one SVG shape. Run with: npm run icons
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const out = path.join(__dirname, '..', 'assets');
// The cap from src/ui/art.js.
const cap = (main, trim, line) => `<path fill="${main}" d="M17 53C16 27 30 11 50 11s33 16 32 42z"/><path fill="none" stroke="${line}" stroke-width="3" stroke-linecap="round" d="M50 14c-9 9-13 22-12 33"/><circle fill="${trim}" cx="50" cy="10" r="4.5"/><path fill="${trim}" d="M42 47h43c9 0 14 4 14 8 0 3-4 5-9 5H38z"/>`;
const icon = `<rect width="512" height="512" rx="112" fill="#8694cf"/><g transform="translate(34 118) scale(4.1)">${cap('#fdfbff', '#f3bccb', '#d5d3ea')}</g>`;
const bare = `<g transform="translate(-60 70) scale(5.6)">${cap('#000', '#000', 'none')}</g>`;
const jobs = [['icon.png', 1024, icon], ['tray.png', 16, icon], ['tray@2x.png', 32, icon],
  ['trayTemplate.png', 18, bare], ['trayTemplate@2x.png', 36, bare]];

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,<p>');
  for (const [name, size, body] of jobs) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">${body}</svg>`;
    const url = await win.webContents.executeJavaScript(`new Promise((ok, no) => { const i = new Image(); i.onerror = no; i.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = ${size}; c.getContext('2d').drawImage(i, 0, 0); ok(c.toDataURL()); };
      i.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg)}); })`);
    fs.writeFileSync(path.join(out, name), Buffer.from(url.split(',')[1], 'base64'));
  }
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
