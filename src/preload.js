const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appset', {
  checkAppUpdate: () => ipcRenderer.invoke('appset:check-update'),
  applyAppUpdate: () => ipcRenderer.invoke('appset:apply-update'),
  onAppUpdate: callback => ipcRenderer.on('appset:self-update', (_event, state) => callback(state)),
  config: () => ipcRenderer.invoke('appset:config'),
  copy: text => ipcRenderer.invoke('appset:copy', text),
  library: retrySetup => ipcRenderer.invoke('appset:library', retrySetup),
  launch: id => ipcRenderer.invoke('appset:launch', id),
  open: () => ipcRenderer.invoke('appset:open'),
  save: ids => ipcRenderer.invoke('appset:save', ids),
  batch: (operation, ids) => ipcRenderer.invoke('appset:batch', operation, ids),
  onSetupProgress: callback => ipcRenderer.on('appset:setup-progress', (_event, message) => callback(message)),
  onProgress: callback => ipcRenderer.on('appset:progress', (_event, update) => callback(update)),
  onCloseBlocked: callback => ipcRenderer.on('appset:close-blocked', () => callback())
});
