// Baut build/icon.ico (16–256 px, PNG-Einträge) aus build/icon.png mit Playwrights Chromium zum Verkleinern.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright'); // nur zum Neuerzeugen des Symbols nötig, nicht für den Build
(async () => {
  const sizes = [16, 24, 32, 48, 64, 128, 256], src = fs.readFileSync(path.join(__dirname, '..', 'icon.svg'), 'utf8');
  const b = await chromium.launch(), pg = await b.newPage(), pngs = [];
  for (const s of sizes) {
    await pg.setViewportSize({ width: s, height: s });
    await pg.setContent(`<body style="margin:0">${src.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body>`);
    pngs.push(await pg.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: s, height: s } }));
  }
  await b.close();
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = 6 + 16 * sizes.length; const dir = [];
  sizes.forEach((s, i) => { const e = Buffer.alloc(16); e[0] = s % 256; e[1] = s % 256; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(off, 12); off += pngs[i].length; dir.push(e); });
  fs.writeFileSync(path.join(__dirname, 'build', 'icon.ico'), Buffer.concat([head, ...dir, ...pngs]));
  console.log('icon.ico geschrieben');
})();
