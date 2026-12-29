const { app, BrowserWindow, protocol, net, ipcMain, shell, Menu, dialog } = require('electron');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

// Eigenes Protokoll statt file://, damit JavaScript-Module und der pdf.js-Worker laden dürfen.
protocol.registerSchemesAsPrivileged([{ scheme: 'papyra', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const WEB = path.join(__dirname, 'web');

let win = null, ready = false, pending = [];
const pdfArgs = argv => argv.slice(1).filter(a => /\.pdf$/i.test(a) && fs.existsSync(a));
function sendFiles(paths) {
  const files = paths.map(p => ({ name: path.basename(p), data: fs.readFileSync(p) }));
  if (!files.length) return;
  if (win && ready) win.webContents.send('open-files', files); else pending.push(...files);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    sendFiles(pdfArgs(argv));
  });
  app.whenReady().then(() => {
    protocol.handle('papyra', req => {
      const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.normalize(path.join(WEB, rel));
      if (!file.startsWith(WEB)) return new Response('Nicht erlaubt', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1360, height: 900, minWidth: 720, minHeight: 500, title: 'Papyra', backgroundColor: '#ffffff', show: false,
      icon: path.join(WEB, 'icon.svg'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.once('ready-to-show', () => win.show());
    // Die Web-App meldet ungespeicherte Änderungen über beforeunload; hier wird daraus eine echte Rückfrage
    win.webContents.on('will-prevent-unload', e => {
      const c = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Schließen ohne Speichern', 'Abbrechen'], defaultId: 1, cancelId: 1,
        title: 'Papyra', message: 'Es gibt ungespeicherte Änderungen.', detail: 'Wenn Sie jetzt schließen, gehen sie verloren.' });
      if (c === 0) e.preventDefault();
    });
    // Links ins Internet im Standardbrowser öffnen, nie im App-Fenster
    win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('papyra://')) e.preventDefault(); });
    ipcMain.on('renderer-ready', () => { ready = true; if (pending.length) { win.webContents.send('open-files', pending); pending = []; } });
    win.loadURL('papyra://app/index.html');
    sendFiles(pdfArgs(process.argv));
  });
  app.on('window-all-closed', () => app.quit());
}
