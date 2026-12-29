const { contextBridge, ipcRenderer } = require('electron');
// Schmale Brücke: Dateien, die Windows beim Start oder per Doppelklick übergibt, landen in der App.
contextBridge.exposeInMainWorld('papyraDesktop', {
  onOpenFiles: cb => { ipcRenderer.on('open-files', (_e, files) => cb(files)); ipcRenderer.send('renderer-ready'); },
});
