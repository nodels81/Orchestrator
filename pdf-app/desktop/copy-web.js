// Kopiert die Web-App (eine Ebene höher) in desktop/web, damit Electron sie mitliefert.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..'), dst = path.join(__dirname, 'web');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(path.join(dst, 'vendor'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/pdf-lib.min.js', 'icon.svg'])
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log('Web-App nach', dst, 'kopiert');
