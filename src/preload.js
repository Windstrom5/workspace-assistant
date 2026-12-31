'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', {
  call: (name, ...args) => ipcRenderer.invoke('call', name, ...args),
  onEvent: (fn) => { ipcRenderer.on('event', (_e, x) => fn(x)); },
});
