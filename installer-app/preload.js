const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('installer', {
  info: () => ipcRenderer.invoke('info'),
  pickDir: () => ipcRenderer.invoke('pick-dir'),
  install: dir => ipcRenderer.invoke('install', dir),
  uninstall: () => ipcRenderer.invoke('uninstall'),
  launch: dir => ipcRenderer.invoke('launch', dir),
  close: () => ipcRenderer.invoke('close'),
  onProgress: fn => ipcRenderer.on('progress', (_e, data) => fn(data)),
});
