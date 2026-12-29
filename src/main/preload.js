'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('githats', {
  call: (method, ...args) => ipcRenderer.invoke('call', method, args),
  onProgress: (fn) => { ipcRenderer.on('progress', (_event, p) => fn(p)); },
  onUpdate: (fn) => { ipcRenderer.on('update', () => fn()); },
  onChange: (fn) => { ipcRenderer.on('changed', () => fn()); },
});
