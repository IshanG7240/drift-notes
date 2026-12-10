'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch, cb) => ipcRenderer.on(ch, (_, ...a) => cb(...a));

contextBridge.exposeInMainWorld('api', {
  list: () => ipcRenderer.invoke('notes:list'),
  trash: () => ipcRenderer.invoke('trash:list'),
  get: (id) => ipcRenderer.invoke('note:get', id),
  update: (id, patch) => ipcRenderer.send('note:update', id, patch),
  create: (fromId) => ipcRenderer.send('note:create', fromId),
  open: (id) => ipcRenderer.send('note:open', id),
  close: (id) => ipcRenderer.send('note:close', id),
  remove: (id) => ipcRenderer.send('note:delete', id),
  pin: (id, on) => ipcRenderer.send('note:pin', id, on),
  resize: (w, h) => ipcRenderer.send('win:resize', w, h),
  ready: () => ipcRenderer.send('note:ready'),
  hide: (id) => ipcRenderer.send('note:hide', id),
  showHub: () => ipcRenderer.send('hub:show'),
  bringToFront: () => ipcRenderer.send('notes:front'),
  restore: (id) => ipcRenderer.send('trash:restore', id),
  purge: (id) => ipcRenderer.send('trash:purge', id),
  emptyTrash: () => ipcRenderer.send('trash:empty'),
  setMode: (id, mode) => ipcRenderer.send('note:mode', id, mode),
  onChanged: (cb) => on('notes:changed', cb),
  onAssign: (cb) => on('note:assign', cb),
  onMode: (cb) => on('note:mode', cb),
  onTab: (cb) => on('note:tab', cb),
  ignore: (on) => ipcRenderer.send('win:ignore', on),
});
