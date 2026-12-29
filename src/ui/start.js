'use strict';
window.githats.onChange(() => refresh());
window.addEventListener('focus', () => {
  if (!state) return;
  refresh();
  if (Date.now() - signInsAt > 30 * 60 * 1000) checkSignIns();
});
Promise.all([loadSystem(), loadUpdate(), call('snapshot').then((s) => { state = s; })])
  .then(() => { render(); if (system.git) checkSignIns(); })
  .catch((e) => { main.textContent = e.message; });
