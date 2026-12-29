const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopGame', {
  load: () => ipcRenderer.sendSync('save:load'),
  write: (json) => ipcRenderer.sendSync('save:write', String(json)),
  quit: () => ipcRenderer.send('game:quit'),
});
