const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appset', {
  config: () => ipcRenderer.invoke('appset:config'),
  copy: text => ipcRenderer.invoke('appset:copy', text),
  library: () => ipcRenderer.invoke('appset:library'),
  help: () => ipcRenderer.invoke('appset:help'),
  open: () => ipcRenderer.invoke('appset:open'),
  save: ids => ipcRenderer.invoke('appset:save', ids),
  batch: (operation, ids) => ipcRenderer.invoke('appset:batch', operation, ids),
  onProgress: callback => ipcRenderer.on('appset:progress', (_event, update) => callback(update)),
  onCloseBlocked: callback => ipcRenderer.on('appset:close-blocked', () => callback())
});
