'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  list: () => ipcRenderer.invoke('notes:list'),
  get: (id) => ipcRenderer.invoke('note:get', id),
  update: (id, patch) => ipcRenderer.send('note:update', id, patch),
  create: (fromId) => ipcRenderer.send('note:create', fromId),
  open: (id) => ipcRenderer.send('note:open', id),
  close: (id) => ipcRenderer.send('note:close', id),
  remove: (id) => ipcRenderer.send('note:delete', id),
  pin: (id, on) => ipcRenderer.send('note:pin', id, on),
  resize: (w, h) => ipcRenderer.send('win:resize', w, h),
  showHub: () => ipcRenderer.send('hub:show'),
  bringToFront: () => ipcRenderer.send('notes:front'),
  onChanged: (cb) => ipcRenderer.on('notes:changed', (_, notes) => cb(notes)),
  onFlash: (cb) => ipcRenderer.on('note:flash', () => cb()),
  onBye: (cb) => ipcRenderer.on('note:bye', () => cb()),
  setMode: (id, mode) => ipcRenderer.send('note:mode', id, mode),
  hide: (id) => ipcRenderer.send('note:hide', id),
  onMode: (cb) => ipcRenderer.on('note:mode', (_, side, mode) => cb(side, mode)),
});
