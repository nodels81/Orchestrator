// Papyra PDF-Werkstatt — Anzeige mit pdf.js, Speichern mit pdf-lib.
// Anmerkungen liegen in PDF-Koordinaten (Punkt, y nach oben) und werden erst beim Speichern in die Datei geschrieben.
const pdfjs = await import('./vendor/pdf.min.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, LineCapStyle,
  PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList } = window.PDFLib;

const $ = id => document.getElementById(id);
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);
const IN_CLAUDE = !!window.claude;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rot = (x, y, R) => { const r = (R || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return [x * c - y * s, x * s + y * c]; };
const norm = a => ((a % 360) + 360) % 360;
const today = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

// ---------- Zustand ----------
const S = {
  sources: new Map(), pages: [], images: new Map(), next: 1,
  tool: 'select', ink: '#1b4fd6', hl: '#ffd400', size: 14, lw: 2,
  zoom: 1, zmode: 'fit', cur: 0, sel: null, draft: null, stamp: null, ed: null,
  undo: [], redo: [], picked: new Set(), name: 'dokument.pdf', dirty: false,
  hits: new Map(), hitList: [], hitCur: -1, texts: new Map(), sample: false,
};
const V = new Map();           // uid -> Ansicht einer Seite
const uid = () => 'p' + S.next++;

const TOOLS = [
  ['select', 'Auswählen', 'V', '<path d="M5 3l6 17 2.2-7.2L20 10.6z"/>'],
  ['text', 'Text', 'T', '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'],
  ['date', 'Datum', 'D', '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
  ['check', 'Haken', 'K', '<path d="M5 12.5l4.5 4.5L19 7"/>'],
  ['cross', 'Kreuz', 'X', '<path d="M6 6l12 12M18 6L6 18"/>'],
  ['hl', 'Markieren', 'H', '<path d="M4 20h16"/><path d="M14 4l5 5-8 8H6v-5z"/>'],
  ['pen', 'Zeichnen', 'P', '<path d="M4 20c4-1 4-6 8-6s3 5 8 4"/><path d="M15 4l5 5"/>'],
  ['rect', 'Rahmen', 'R', '<rect x="4" y="6" width="16" height="12" rx="1"/>'],
  ['cover', 'Abdecken', 'A', '<rect x="4" y="6" width="16" height="12" rx="1" fill="currentColor" opacity=".25"/><path d="M4 6h16v12H4z"/>'],
  ['sign', 'Unterschrift', 'U', '<path d="M3 17c3-6 5-10 7-10 3 0-2 10 1 10 2 0 3-4 5-4 1 0 1 3 3 3"/><path d="M3 21h18"/>'],
  ['image', 'Bild', 'B', '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 18l5-5 4 4 2-2 4 4"/>'],
];
const INKS = ['#121212', '#1b4fd6', '#e3120b', '#1f8a4c'];
const HLS = ['#ffd400', '#7be07b', '#ff8fc8', '#7cc8ff'];
const TIPS = {
  select: 'Anmerkung anklicken, ziehen, mit Entf löschen. Doppelklick auf Text zum Bearbeiten.',
  text: 'Klicken, wo der Text stehen soll. Strg+Enter oder Klick daneben schließt ab.',
  date: 'Klicken, um das heutige Datum einzusetzen.',
  check: 'Klicken, um einen Haken zu setzen.', cross: 'Klicken, um ein Kreuz zu setzen.',
  hl: 'Bereich aufziehen, um ihn zu markieren.', pen: 'Mit gedrückter Maus frei zeichnen.',
  rect: 'Rahmen aufziehen.', cover: 'Bereich aufziehen, um ihn weiß abzudecken.',
  sign: 'Klicken, wo die Unterschrift hin soll.', image: 'Klicken, wo das Bild hin soll.',
};

// ---------- Hilfen ----------
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
function ask(msg, password = false) {
  return new Promise(res => {
    const d = $('d-ask'), inp = $('ask-in');
    $('ask-msg').textContent = msg; inp.hidden = !password; inp.value = '';
    const done = v => { d.close(); $('ask-yes').onclick = $('ask-no').onclick = null; res(v); };
    $('ask-yes').onclick = () => done(password ? inp.value : true);
    $('ask-no').onclick = () => done(password ? null : false);
    d.oncancel = e => { e.preventDefault(); done(password ? null : false); };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('ask-yes').click(); } };
    d.showModal(); (password ? inp : $('ask-yes')).focus();
  });
}
const pageOf = uid => S.pages.find(p => p.uid === uid);
const curPage = () => S.pages[S.cur];
function setDirty(v = true) { S.dirty = v; $('docname').textContent = S.name + (S.sample ? ' · Beispieldokument' : '') + (v ? ' •' : ''); }

// ---------- Quellen ----------
async function addSource(bytes, name) {
  const id = 's' + S.next++;
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  task.onPassword = async (cb, reason) => {
    const pw = await ask(reason === 2 ? 'Falsches Passwort. Bitte erneut eingeben:' : `„${name}“ ist geschützt. Passwort:`, true);
    if (pw == null) task.destroy(); else cb(pw);
  };
  const pdf = await task.promise;
  const src = { id, name, bytes, pdf, cache: [], fields: [], lib: true };
  S.sources.set(id, src);
  await readFields(src);
  return src;
}
const getPg = (src, i) => (src.cache[i] ||= src.pdf.getPage(i + 1));
async function loadLib(src) {
  try { return await PDFDocument.load(src.bytes, { updateMetadata: false }); }
  catch { src.lib = false; return null; }
}

async function imageToPdf(file) {
  const im = await loadImage(file);
  const d = await PDFDocument.create();
  const emb = im.kind === 'png' ? await d.embedPng(im.bytes) : await d.embedJpg(im.bytes);
  const maxW = 595.28, maxH = 841.89;
  let w = im.img.naturalWidth * 0.75, h = im.img.naturalHeight * 0.75;
  const f = Math.min(1, maxW / w, maxH / h); w *= f; h *= f;
  const p = d.addPage([w, h]); p.drawImage(emb, { x: 0, y: 0, width: w, height: h });
  return d.save();
}
async function loadImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image(); img.src = url; await img.decode();
  let bytes, kind;
  if (file.type === 'image/png') { bytes = new Uint8Array(await file.arrayBuffer()); kind = 'png'; }
  else if (file.type === 'image/jpeg') { bytes = new Uint8Array(await file.arrayBuffer()); kind = 'jpg'; }
  else {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    bytes = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer()); kind = 'png';
  }
  return { img, bytes, kind };
}

async function handleFiles(files, mode) {
  files = [...files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name) || /^image\/(png|jpeg|webp)$/.test(f.type));
  if (!files.length) return toast('Bitte PDF- oder Bilddateien wählen.');
  if (mode === 'new' && S.dirty && !(await ask('Ungespeicherte Änderungen verwerfen und neue Datei öffnen?'))) return;
  const added = [];
  for (const f of files) {
    try {
      const isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
      const bytes = isPdf ? new Uint8Array(await f.arrayBuffer()) : await imageToPdf(f);
      const src = await addSource(bytes, f.name);
      for (let i = 0; i < src.pdf.numPages; i++) added.push({ uid: uid(), src: src.id, idx: i, rot: 0, ann: [] });
    } catch (e) { console.error(e); toast(`„${f.name}“ konnte nicht geöffnet werden.`); }
  }
  if (!added.length) return;
  if (mode === 'new') {
    for (const [id, s] of S.sources) if (!added.some(p => p.src === id)) { s.pdf.destroy(); S.sources.delete(id); }
    S.pages = added; S.undo = []; S.redo = []; S.picked.clear(); S.sel = null; S.texts.clear(); clearHits();
    S.name = files[0].name.replace(/\.(png|jpe?g|webp)$/i, '.pdf'); S.sample = false; S.cur = 0;
    $('m-title').value = ''; $('m-author').value = '';
    try { const meta = await S.sources.get(added[0].src).pdf.getMetadata(); $('m-title').value = meta.info?.Title || ''; $('m-author').value = meta.info?.Author || ''; } catch {}
    setDirty(false); await buildViewer(); applyZoomMode(); view.scrollTop = 0;
  } else {
    snap(); S.pages.push(...added); setDirty(); await buildViewer();
    toast(`${added.length} Seite${added.length > 1 ? 'n' : ''} angefügt.`);
  }
  renderForm(); updateUndo();
}

// ---------- Rückgängig ----------
const snapshot = () => JSON.stringify(S.pages);
function snap() { S.undo.push(snapshot()); if (S.undo.length > 100) S.undo.shift(); S.redo = []; setDirty(); updateUndo(); }
async function restore(json) {
  const before = S.pages.map(p => p.uid + p.rot).join();
  S.pages = JSON.parse(json); S.sel = null;
  const after = S.pages.map(p => p.uid + p.rot).join();
  if (before === after) { for (const p of S.pages) { const v = V.get(p.uid); v.p = p; drawOv(v); } refreshThumbs(); }
  else { S.cur = Math.min(S.cur, S.pages.length - 1); await buildViewer(true); }
  setDirty(); updateUndo();
}
async function undo() { if (!S.undo.length) return; closeEditor(true); S.redo.push(snapshot()); await restore(S.undo.pop()); }
async function redo() { if (!S.redo.length) return; S.undo.push(snapshot()); await restore(S.redo.pop()); }
function updateUndo() { $('b-undo').disabled = !S.undo.length; $('b-redo').disabled = !S.redo.length; }

// ---------- Ansicht ----------
const view = $('view'), pagesEl = $('pages');
const io = new IntersectionObserver(ents => {
  for (const en of ents) {
    const v = en.target._v; if (!v) continue;
    if (en.isIntersecting && !v.done) { v.done = true; renderPage(v); }
    else if (!en.isIntersecting && v.done && V.size > 12) { v.task?.cancel(); v.done = false; v.cv.width = v.ov.width = 0; }
  }
}, { root: view, rootMargin: '900px 0px' });

async function buildViewer(keepScroll) {
  closeEditor(true);
  const cur = S.cur;
  io.disconnect(); V.forEach(v => v.task?.cancel()); V.clear(); pagesEl.textContent = '';
  for (const p of S.pages) {
    const pg = await getPg(S.sources.get(p.src), p.idx);
    const R = norm(pg.rotate + p.rot);
    const el = document.createElement('div'); el.className = 'page';
    const cv = document.createElement('canvas'), ov = document.createElement('canvas'); ov.className = 'ov';
    el.append(cv, ov); pagesEl.append(el);
    const v = { p, el, cv, ov, pg, R, vp: null, done: false, task: null };
    el._v = v; V.set(p.uid, v); sizePage(v); bindPage(v); io.observe(el);
  }
  $('pg-n').textContent = S.pages.length;
  buildThumbs(); renderStats();
  if (keepScroll) jump(Math.min(cur, S.pages.length - 1), false);
}
function sizePage(v) {
  v.vp = v.pg.getViewport({ scale: S.zoom, rotation: v.R });
  v.el.style.width = Math.floor(v.vp.width) + 'px'; v.el.style.height = Math.floor(v.vp.height) + 'px';
}
async function renderPage(v) {
  v.task?.cancel();
  const dpr = DPR(), vp = v.vp;
  const w = Math.floor(vp.width * dpr), h = Math.floor(vp.height * dpr);
  const off = document.createElement('canvas'); off.width = w; off.height = h;
  const task = v.pg.render({ canvasContext: off.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjs.AnnotationMode.ENABLE });
  v.task = task;
  try { await task.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') console.error(e); return; }
  if (v.task !== task) return;
  v.task = null;
  v.cv.width = w; v.cv.height = h; v.cv.getContext('2d').drawImage(off, 0, 0);
  drawOv(v);
}
function setZoom(z, mode = 'custom') {
  z = Math.max(0.25, Math.min(4, z));
  const ratio = (view.scrollTop + view.clientHeight / 2) / Math.max(1, pagesEl.scrollHeight);
  S.zoom = z; S.zmode = mode; closeEditor(true);
  const sel = $('z-sel');
  if (mode === 'custom') { const o = [...sel.options].find(o => +o.value === z); if (o) sel.value = o.value; else { sel.options[sel.options.length - 1].textContent = Math.round(z * 100) + ' %'; sel.value = 'custom'; } }
  else sel.value = mode;
  for (const v of V.values()) { sizePage(v); v.done = false; io.unobserve(v.el); io.observe(v.el); }
  view.scrollTop = ratio * pagesEl.scrollHeight - view.clientHeight / 2;
}
function applyZoomMode() {
  const p = curPage(); if (!p) return;
  const v = V.get(p.uid); const base = v.pg.getViewport({ scale: 1, rotation: v.R });
  if (S.zmode === 'fit') setZoom(Math.min(2, (view.clientWidth - 48) / base.width), 'fit');
  else if (S.zmode === 'page') setZoom(Math.min((view.clientWidth - 48) / base.width, (view.clientHeight - 48) / base.height), 'page');
}
const ZSTEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const zoomStep = d => setZoom(d > 0 ? (ZSTEPS.find(z => z > S.zoom + 0.001) ?? 4) : ([...ZSTEPS].reverse().find(z => z < S.zoom - 0.001) ?? 0.25));

function jump(i, smooth = true) {
  const p = S.pages[i]; if (!p || !V.get(p.uid)) return;
  const el = V.get(p.uid).el;
  view.scrollTo({ top: el.offsetTop - 16, behavior: smooth ? 'smooth' : 'auto' });
  setCur(i);
}
function setCur(i) {
  if (i === S.cur && $('pg-in').value == i + 1) return;
  S.cur = i; $('pg-in').value = i + 1;
  document.querySelectorAll('.th.cur').forEach(t => t.classList.remove('cur'));
  const th = $('thumbs').children[i]; if (th) { th.classList.add('cur'); th.scrollIntoView({ block: 'nearest' }); }
  renderStats();
}
let scrollRaf = 0;
view.addEventListener('scroll', () => {
  cancelAnimationFrame(scrollRaf);
  scrollRaf = requestAnimationFrame(() => {
    const mid = view.scrollTop + view.clientHeight * 0.35;
    let i = 0; for (const [k, p] of S.pages.entries()) { const el = V.get(p.uid)?.el; if (!el) return; if (el.offsetTop <= mid) i = k; else break; }
    setCur(i);
  });
});

// ---------- Anmerkungen zeichnen ----------
const mctx = document.createElement('canvas').getContext('2d');
const lines = a => a.text.split('\n');
function textW(a) { mctx.font = `${a.s}px Helvetica, Arial, sans-serif`; return Math.max(...lines(a).map(l => mctx.measureText(l).width), a.s * 0.5); }
function bbox(a) {
  if (a.t === 'text') {
    const w = textW(a), n = lines(a).length, lh = a.s * 1.2;
    const pts = [[0, a.s * 0.85], [w, a.s * 0.85], [0, -(n - 1) * lh - a.s * 0.25], [w, -(n - 1) * lh - a.s * 0.25]].map(([x, y]) => rot(x, y, a.r));
    const xs = pts.map(p => p[0] + a.x), ys = pts.map(p => p[1] + a.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (a.t === 'ink') {
    const all = a.st.flat(), h = a.lw / 2;
    return [Math.min(...all.map(p => p[0])) - h, Math.min(...all.map(p => p[1])) - h, Math.max(...all.map(p => p[0])) + h, Math.max(...all.map(p => p[1])) + h];
  }
  return [a.x, a.y, a.x + a.w, a.y + a.h];
}
function paintAnn(ctx, a) {
  ctx.save();
  switch (a.t) {
    case 'text': {
      ctx.fillStyle = a.c; ctx.font = `${a.s}px Helvetica, Arial, sans-serif`;
      lines(a).forEach((l, k) => { ctx.save(); const [ox, oy] = rot(0, -k * a.s * 1.2, a.r); ctx.translate(a.x + ox, a.y + oy); ctx.rotate((a.r || 0) * Math.PI / 180); ctx.scale(1, -1); ctx.fillText(l, 0, 0); ctx.restore(); });
      break;
    }
    case 'hl': ctx.globalAlpha = 0.4; ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = a.c; ctx.fillRect(a.x, a.y, a.w, a.h); break;
    case 'cover': ctx.fillStyle = '#ffffff'; ctx.fillRect(a.x, a.y, a.w, a.h); break;
    case 'rect': ctx.strokeStyle = a.c; ctx.lineWidth = a.lw; ctx.strokeRect(a.x, a.y, a.w, a.h); break;
    case 'ink':
      ctx.strokeStyle = ctx.fillStyle = a.c; ctx.lineWidth = a.lw; ctx.lineCap = ctx.lineJoin = 'round';
      for (const st of a.st) {
        if (st.length === 1) { ctx.beginPath(); ctx.arc(st[0][0], st[0][1], a.lw / 2, 0, 7); ctx.fill(); continue; }
        ctx.beginPath(); st.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
      }
      break;
    case 'img': {
      const im = S.images.get(a.id); if (!im) break;
      const R = a.r || 0, sw = R % 180 ? a.h : a.w, sh = R % 180 ? a.w : a.h;
      ctx.translate(a.x + a.w / 2, a.y + a.h / 2); ctx.rotate(R * Math.PI / 180); ctx.scale(1, -1);
      ctx.drawImage(im.img, -sw / 2, -sh / 2, sw, sh); break;
    }
  }
  ctx.restore();
}
const RESIZE = new Set(['img', 'hl', 'cover', 'rect']);
function drawOv(v) {
  if (!v.cv.width) return;
  const o = v.ov, dpr = DPR();
  if (o.width !== v.cv.width || o.height !== v.cv.height) { o.width = v.cv.width; o.height = v.cv.height; }
  const ctx = o.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, o.width, o.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.transform(...v.vp.transform);
  const z = S.zoom;
  v.p.ann.forEach((a, i) => { if (!(S.ed && S.ed.v === v && S.ed.idx === i)) paintAnn(ctx, a); });
  if (S.draft?.uid === v.p.uid) paintAnn(ctx, S.draft.a);
  const hits = S.hits.get(v.p.uid);
  if (hits) for (const h of hits) {
    const on = S.hitList[S.hitCur] === h;
    ctx.fillStyle = on ? 'rgba(255,120,0,.45)' : 'rgba(255,200,0,.35)'; ctx.fillRect(h.x, h.y, h.w, h.h);
  }
  if (S.sel?.uid === v.p.uid) {
    const a = v.p.ann[S.sel.i];
    if (a) {
      const [x0, y0, x1, y1] = bbox(a), pad = 3 / z;
      ctx.save(); ctx.strokeStyle = '#2e6f8e'; ctx.lineWidth = 1.5 / z; ctx.setLineDash([4 / z, 3 / z]);
      ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad); ctx.restore();
      if (RESIZE.has(a.t)) { const s = 9 / z; ctx.fillStyle = '#2e6f8e'; ctx.fillRect(a.x + a.w - s / 2, a.y - s / 2, s, s); }
    }
  }
}
const redraw = uid => { const v = V.get(uid); if (v) drawOv(v); };
function select(sel) { const old = S.sel?.uid; S.sel = sel; if (old) redraw(old); if (sel) redraw(sel.uid); syncStyleToSel(); }

// ---------- Eingabe auf der Seite ----------
let drag = null;
function pt(e, v) { const r = v.ov.getBoundingClientRect(); return v.vp.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top); }
function hitTest(p, P) {
  const tol = 4 / S.zoom;
  for (let i = p.ann.length - 1; i >= 0; i--) {
    const [x0, y0, x1, y1] = bbox(p.ann[i]);
    if (P[0] >= x0 - tol && P[0] <= x1 + tol && P[1] >= y0 - tol && P[1] <= y1 + tol) return i;
  }
  return -1;
}
function moveAnn(a, dx, dy) { if (a.t === 'ink') a.st = a.st.map(s => s.map(([x, y]) => [x + dx, y + dy])); else { a.x += dx; a.y += dy; } }
function addAnn(v, a) { snap(); v.p.ann.push(a); select({ uid: v.p.uid, i: v.p.ann.length - 1 }); thumbLater(v.p.uid); }
function mark(P, R, kind, s) {
  const loc = kind === 'check' ? [[[-0.42, 0.02], [-0.12, -0.3], [0.45, 0.34]]] : [[[-0.35, 0.35], [0.35, -0.35]], [[-0.35, -0.35], [0.35, 0.35]]];
  return { t: 'ink', c: S.ink, lw: Math.max(1.2, s / 8), st: loc.map(st => st.map(([x, y]) => { const [a, b] = rot(x * s, y * s, R); return [P[0] + a, P[1] + b]; })) };
}
function makeText(P, text, R, s = S.size) { const [ox, oy] = rot(0, -0.8 * s, R); return { t: 'text', x: P[0] + ox, y: P[1] + oy, s, c: S.ink, r: R, text }; }

function bindPage(v) {
  v.ov.addEventListener('pointerdown', e => down(e, v));
  v.ov.addEventListener('pointermove', e => move(e, v));
  v.ov.addEventListener('pointerup', e => up(e, v));
  v.ov.addEventListener('pointercancel', () => { drag = null; S.draft = null; drawOv(v); });
  v.ov.addEventListener('dblclick', e => {
    const i = hitTest(v.p, pt(e, v));
    if (i >= 0 && v.p.ann[i].t === 'text') openEditor(v, null, i);
  });
}
function down(e, v) {
  if (e.button > 0) return;
  if (Date.now() - (S.edClosed || 0) < 80) return;
  const P = pt(e, v), T = S.tool, p = v.p;
  setCur(S.pages.indexOf(p));
  if (T === 'select') {
    const s = S.sel?.uid === p.uid ? p.ann[S.sel.i] : null;
    if (s && RESIZE.has(s.t) && Math.hypot(P[0] - (s.x + s.w), P[1] - s.y) < 10 / S.zoom) {
      drag = { k: 'res', v, a: s, top: s.y + s.h, ratio: s.h / s.w, moved: false };
    } else {
      const i = hitTest(p, P);
      if (i < 0) { select(null); return; }
      select({ uid: p.uid, i }); drag = { k: 'move', v, a: p.ann[i], last: P, moved: false };
    }
  } else if (T === 'hl' || T === 'cover' || T === 'rect') {
    drag = { k: 'box', v, P0: P };
    S.draft = { uid: p.uid, a: { t: T, x: P[0], y: P[1], w: 0, h: 0, c: T === 'hl' ? S.hl : S.ink, lw: S.lw } };
  } else if (T === 'pen') {
    drag = { k: 'pen', v }; S.draft = { uid: p.uid, a: { t: 'ink', c: S.ink, lw: S.lw, st: [[P]] } }; drawOv(v);
  } else if (T === 'text') { openEditor(v, P); return; }
  else if (T === 'date') { addAnn(v, makeText(P, today(), v.R)); return; }
  else if (T === 'check' || T === 'cross') { addAnn(v, mark(P, v.R, T, Math.max(10, S.size))); return; }
  else if (T === 'sign' || T === 'image') {
    const st = S.stamp; if (!st) { T === 'sign' ? openSig() : $('f-img').click(); return; }
    const sw = v.R % 180 ? st.h : st.w, sh = v.R % 180 ? st.w : st.h;
    addAnn(v, { t: 'img', id: st.id, x: P[0] - sw / 2, y: P[1] - sh / 2, w: sw, h: sh, r: v.R });
    S.stamp = null; setTool('select'); return;
  }
  v.ov.setPointerCapture(e.pointerId);
}
function move(e, v) {
  if (!drag || drag.v !== v) return;
  const P = pt(e, v), a = drag.a;
  if (drag.k === 'move') {
    if (!drag.moved) { snap(); drag.moved = true; }
    moveAnn(a, P[0] - drag.last[0], P[1] - drag.last[1]); drag.last = P;
  } else if (drag.k === 'res') {
    if (!drag.moved) { snap(); drag.moved = true; }
    const w = Math.max(6, P[0] - a.x), h = a.t === 'img' ? w * drag.ratio : Math.max(4, drag.top - P[1]);
    a.w = w; a.h = h; a.y = drag.top - h;
  } else if (drag.k === 'box') {
    const d = S.draft.a, [x0, y0] = drag.P0;
    d.x = Math.min(x0, P[0]); d.y = Math.min(y0, P[1]); d.w = Math.abs(P[0] - x0); d.h = Math.abs(P[1] - y0);
  } else if (drag.k === 'pen') {
    const st = S.draft.a.st[0], l = st[st.length - 1];
    if (Math.hypot(P[0] - l[0], P[1] - l[1]) > 0.6 / S.zoom) st.push(P);
  }
  drawOv(v);
}
function up(e, v) {
  if (!drag || drag.v !== v) return;
  const k = drag.k, P0 = drag.P; drag = null;
  if (k === 'text') { openEditor(v, P0); return; }
  if (k === 'box') { const d = S.draft.a; S.draft = null; if (d.w > 2 && d.h > 2) addAnn(v, d); else drawOv(v); return; }
  if (k === 'pen') {
    const d = S.draft.a; S.draft = null; snap();
    const last = v.p.ann[v.p.ann.length - 1];
    // Striche kurz nacheinander gehören zu einer Zeichnung (z. B. Buchstaben) und lassen sich gemeinsam verschieben
    if (last?.t === 'ink' && last._t && Date.now() - last._t < 1500 && last.c === d.c && last.lw === d.lw) last.st.push(d.st[0]);
    else v.p.ann.push(d);
    v.p.ann[v.p.ann.length - 1]._t = Date.now();
    drawOv(v); thumbLater(v.p.uid); return;
  }
  thumbLater(v.p.uid); drawOv(v);
}

// ---------- Texteditor ----------
function openEditor(v, P, idx = null) {
  closeEditor(true);
  const a = idx != null ? v.p.ann[idx] : null;
  const s = a ? a.s : S.size, R = a ? a.r || 0 : v.R, c = a ? a.c : S.ink;
  const origin = a ? [a.x, a.y] : (() => { const t = makeText(P, '', R, s); return [t.x, t.y]; })();
  const [tx, ty] = rot(0, 0.85 * s, R);
  const [vx, vy] = v.vp.convertToViewportPoint(origin[0] + tx, origin[1] + ty);
  const ta = document.createElement('textarea'); ta.className = 'ed';
  Object.assign(ta.style, { left: vx + 'px', top: vy + 'px', fontSize: s * S.zoom + 'px', color: c });
  ta.value = a ? a.text : ''; ta.rows = 1; ta.spellcheck = true; ta.setAttribute('aria-label', 'Text');
  const fit = () => { ta.style.height = 'auto'; ta.style.width = 'auto'; ta.style.width = Math.max(60, ta.scrollWidth + 8) + 'px'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') closeEditor(false);
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) closeEditor(true);
  });
  v.el.append(ta);
  S.ed = { v, ta, idx, origin, R, s, c };
  if (a) drawOv(v);
  fit(); ta.focus({ preventScroll: true }); setTimeout(() => S.ed?.ta === ta && ta.focus({ preventScroll: true }), 0);
}
function closeEditor(commit) {
  const ed = S.ed; if (!ed) return;
  S.ed = null;
  const txt = ed.ta.value.replace(/\s+$/, ''); ed.ta.remove();
  const p = ed.v.p;
  if (commit) {
    if (ed.idx != null) { const a = p.ann[ed.idx]; if (txt && txt !== a.text) { snap(); a.text = txt; } else if (!txt) { snap(); p.ann.splice(ed.idx, 1); S.sel = null; } }
    else if (txt) { snap(); p.ann.push({ t: 'text', x: ed.origin[0], y: ed.origin[1], s: ed.s, c: ed.c, r: ed.R, text: txt }); S.sel = { uid: p.uid, i: p.ann.length - 1 }; }
  }
  drawOv(ed.v); thumbLater(p.uid);
}

// Klick außerhalb des Textfelds schließt es ab (statt blur, das auch beim Fensterwechsel feuert)
document.addEventListener('pointerdown', e => { if (S.ed && !e.target.closest('.ed')) { closeEditor(true); S.edClosed = Date.now(); } }, true);

// ---------- Werkzeugleiste ----------
function buildTools() {
  const t = $('tools');
  t.innerHTML = TOOLS.map(([id, label, key, icon]) => `<button data-tool="${id}" title="${label} (${key})"><svg viewBox="0 0 24 24">${icon}</svg><span>${label}</span></button>`).join('')
    + `<i class="sep"></i><span id="sws"></span><input type="color" id="c-pick" aria-label="Eigene Farbe">`
    + `<label id="sz-l">Größe <input type="range" id="sz" min="6" max="48" step="1"></label><span id="sz-v" class="tip"></span>`
    + `<span id="tip" class="tip"></span>`;
  t.addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
  $('c-pick').addEventListener('input', e => setColor(e.target.value));
  $('sz').addEventListener('input', e => setSize(+e.target.value));
  $('sz').addEventListener('change', () => { S._sizeSnap = false; });
}
function setTool(id) {
  closeEditor(true);
  S.tool = id; document.body.dataset.tool = id;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === id));
  if (id !== 'select') select(null);
  if (id === 'sign' && !S.stamp) openSig();
  if (id === 'image' && !S.stamp) $('f-img').click();
  if (id !== 'sign' && id !== 'image') S.stamp = null;
  $('tip').textContent = TIPS[id];
  renderStyle();
}
function styleTarget() { const a = S.sel && pageOf(S.sel.uid)?.ann[S.sel.i]; return a || null; }
function renderStyle() {
  const a = styleTarget(), t = a ? (a.t === 'ink' ? 'pen' : a.t) : S.tool;
  const isHl = t === 'hl', cur = a ? a.c : isHl ? S.hl : S.ink;
  const showColor = !['cover', 'sign', 'image', 'img'].includes(t) && !(t === 'select' && !a);
  $('sws').innerHTML = showColor ? (isHl ? HLS : INKS).map(c => `<button class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="background:${c}" aria-label="Farbe ${c}"></button>`).join('') : '';
  $('sws').querySelectorAll('.sw').forEach(b => b.onclick = () => setColor(b.dataset.c));
  $('c-pick').hidden = !showColor; $('c-pick').value = cur;
  const isText = ['text', 'date', 'check', 'cross'].includes(t), isLine = ['pen', 'rect'].includes(t);
  $('sz-l').hidden = !(isText || isLine); $('sz-v').hidden = $('sz-l').hidden;
  const sz = $('sz');
  if (isText) { sz.min = 6; sz.max = 48; sz.step = 1; sz.value = a?.t === 'text' ? a.s : S.size; $('sz-v').textContent = sz.value + ' pt'; }
  if (isLine) { sz.min = 0.5; sz.max = 10; sz.step = 0.5; sz.value = a ? a.lw : S.lw; $('sz-v').textContent = sz.value + ' pt'; }
  $('sz-l').firstChild.textContent = isText ? 'Schrift ' : 'Linie ';
}
const syncStyleToSel = () => renderStyle();
function setColor(c) {
  const a = styleTarget();
  if (a && a.t !== 'cover' && a.t !== 'img') { snap(); a.c = c; redraw(S.sel.uid); thumbLater(S.sel.uid); if (a.t === 'hl') S.hl = c; else S.ink = c; }
  else if (S.tool === 'hl') S.hl = c; else S.ink = c;
  if (S.ed) { S.ed.c = c; S.ed.ta.style.color = c; }
  renderStyle();
}
function setSize(n) {
  const a = styleTarget();
  $('sz-v').textContent = n + ' pt';
  if (a && (a.t === 'text' || a.t === 'ink' || a.t === 'rect')) {
    if (!S._sizeSnap) { snap(); S._sizeSnap = true; }
    if (a.t === 'text') a.s = n; else a.lw = n;
    redraw(S.sel.uid); thumbLater(S.sel.uid); return;
  }
  if (['pen', 'rect'].includes(S.tool)) S.lw = n; else S.size = n;
  if (S.ed) { S.ed.s = n; S.ed.ta.style.fontSize = n * S.zoom + 'px'; }
}

// ---------- Unterschrift ----------
const sigC = $('sig-c'), sigX = sigC.getContext('2d');
let sigMode = 'draw', sigInk = false, sigLast = null;
function readLastSig() { try { return localStorage.getItem('papyra.sig'); } catch { return null; } }
function openSig() {
  sigMode = 'draw'; clearSig(); $('sig-name').value = '';
  $('sig-last-b').hidden = !readLastSig();
  sigTabs(); $('d-sig').showModal();
}
function sigTabs() {
  document.querySelectorAll('[data-sig]').forEach(b => b.classList.toggle('on', b.dataset.sig === sigMode));
  $('sig-name').hidden = sigMode !== 'type';
  if (sigMode === 'type') { $('sig-name').focus(); drawTyped(); }
  if (sigMode === 'last') { const im = new Image(); im.onload = () => { clearSig(); const f = Math.min(sigC.width / im.width, sigC.height / im.height, 1); sigX.drawImage(im, (sigC.width - im.width * f) / 2, (sigC.height - im.height * f) / 2, im.width * f, im.height * f); sigInk = true; }; im.src = readLastSig(); }
  if (sigMode === 'draw') clearSig();
}
function clearSig() { sigX.setTransform(1, 0, 0, 1, 0, 0); sigX.clearRect(0, 0, sigC.width, sigC.height); sigInk = false; }
async function drawTyped() {
  clearSig(); const n = $('sig-name').value.trim(); if (!n) return;
  try { await document.fonts.load('600 80px Caveat'); } catch {}
  let size = 96; sigX.font = `600 ${size}px Caveat, cursive`;
  while (sigX.measureText(n).width > sigC.width - 40 && size > 20) { size -= 4; sigX.font = `600 ${size}px Caveat, cursive`; }
  sigX.fillStyle = '#16225c'; sigX.textAlign = 'center'; sigX.textBaseline = 'alphabetic';
  sigX.fillText(n, sigC.width / 2, sigC.height * 0.72); sigInk = true;
}
const sigPt = e => { const r = sigC.getBoundingClientRect(); return [(e.clientX - r.left) * sigC.width / r.width, (e.clientY - r.top) * sigC.height / r.height]; };
sigC.addEventListener('pointerdown', e => { if (sigMode !== 'draw') { sigMode = 'draw'; sigTabs(); } sigLast = sigPt(e); sigC.setPointerCapture(e.pointerId); sigX.beginPath(); sigX.arc(sigLast[0], sigLast[1], 1.6, 0, 7); sigX.fillStyle = '#16225c'; sigX.fill(); sigInk = true; });
sigC.addEventListener('pointermove', e => { if (!sigLast) return; const p = sigPt(e); sigX.strokeStyle = '#16225c'; sigX.lineWidth = 3.4; sigX.lineCap = sigX.lineJoin = 'round'; sigX.beginPath(); sigX.moveTo(...sigLast); sigX.lineTo(...p); sigX.stroke(); sigLast = p; });
sigC.addEventListener('pointerup', () => sigLast = null);
document.querySelectorAll('[data-sig]').forEach(b => b.onclick = () => { sigMode = b.dataset.sig; sigTabs(); });
$('sig-name').addEventListener('input', drawTyped);
$('sig-clear').onclick = () => { clearSig(); $('sig-name').value = ''; };
$('sig-cancel').onclick = () => { $('d-sig').close(); if (!S.stamp) setTool('select'); };
$('d-sig').addEventListener('cancel', () => { if (!S.stamp) setTool('select'); });
$('sig-ok').onclick = async () => {
  if (!sigInk) return toast('Bitte zuerst unterschreiben.');
  const { data, w, h } = trimCanvas(sigC);
  try { localStorage.setItem('papyra.sig', data); } catch {}
  const bytes = Uint8Array.from(atob(data.split(',')[1]), c => c.charCodeAt(0));
  const img = new Image(); img.src = data; await img.decode();
  const id = 'i' + S.next++; S.images.set(id, { img, bytes, kind: 'png' });
  const W = 150; S.stamp = { id, w: W, h: W * h / w };
  $('d-sig').close(); S.tool = 'sign'; setTool('sign'); toast('Jetzt auf die Stelle im Dokument klicken.');
};
function trimCanvas(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return { data: o.toDataURL('image/png'), w: o.width, h: o.height };
}
$('f-img').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) { if (!S.stamp) setTool('select'); return; }
  try {
    const im = await loadImage(f); const id = 'i' + S.next++; S.images.set(id, im);
    const W = Math.min(220, im.img.naturalWidth * 0.75); S.stamp = { id, w: W, h: W * im.img.naturalHeight / im.img.naturalWidth };
    S.tool = 'image'; setTool('image'); toast('Jetzt auf die Stelle im Dokument klicken.');
  } catch { toast('Bild konnte nicht gelesen werden.'); }
});

// ---------- Seitenminiaturen ----------
let thumbToken = 0;
function buildThumbs() {
  const box = $('thumbs'); box.textContent = '';
  S.pages.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'th' + (i === S.cur ? ' cur' : ''); d.draggable = true; d.dataset.uid = p.uid;
    d.innerHTML = `<canvas></canvas><label><input type="checkbox" ${S.picked.has(p.uid) ? 'checked' : ''} aria-label="Seite ${i + 1} wählen"> ${i + 1}</label>`;
    box.append(d);
  });
  updatePickHint(); refreshThumbs();
}
async function refreshThumbs() {
  const tok = ++thumbToken;
  for (const th of $('thumbs').children) { if (tok !== thumbToken) return; await paintThumb(th); }
}
async function paintThumb(th) {
  const v = V.get(th.dataset.uid); if (!v) return;
  const base = v.pg.getViewport({ scale: 1, rotation: v.R }), sc = 120 / Math.max(base.width, base.height * 0.8);
  const vp = v.pg.getViewport({ scale: sc, rotation: v.R }), dpr = DPR();
  const c = th.querySelector('canvas'), off = document.createElement('canvas');
  off.width = Math.floor(vp.width * dpr); off.height = Math.floor(vp.height * dpr);
  const ctx = off.getContext('2d');
  try { await v.pg.render({ canvasContext: ctx, viewport: vp, transform: [dpr, 0, 0, dpr, 0, 0] }).promise; } catch { return; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.transform(...vp.transform);
  for (const a of v.p.ann) paintAnn(ctx, a);
  c.width = off.width; c.height = off.height; c.style.width = Math.floor(vp.width) + 'px'; c.style.height = Math.floor(vp.height) + 'px';
  c.getContext('2d').drawImage(off, 0, 0);
}
const thumbT = new Map();
function thumbLater(uid) { clearTimeout(thumbT.get(uid)); thumbT.set(uid, setTimeout(() => { const th = $('thumbs').querySelector(`[data-uid="${uid}"]`); if (th) paintThumb(th); }, 350)); }
function updatePickHint() { const n = S.picked.size; $('pick-hint').textContent = n ? `${n} Seite${n > 1 ? 'n' : ''} gewählt — Aktionen gelten für die Auswahl.` : 'Haken setzen, um mehrere Seiten zu wählen. Ziehen zum Umsortieren.'; }
const thumbs = $('thumbs');
thumbs.addEventListener('click', e => {
  const th = e.target.closest('.th'); if (!th) return;
  if (e.target.matches('input')) { e.target.checked ? S.picked.add(th.dataset.uid) : S.picked.delete(th.dataset.uid); updatePickHint(); return; }
  if (e.target.closest('label')) return;
  jump([...thumbs.children].indexOf(th));
  if (matchMedia('(max-width:760px)').matches) $('side').classList.remove('open');
});
let dragUid = null;
thumbs.addEventListener('dragstart', e => { const th = e.target.closest('.th'); dragUid = th?.dataset.uid; e.dataTransfer.setData('text/x-papyra', dragUid); e.dataTransfer.effectAllowed = 'move'; });
thumbs.addEventListener('dragover', e => {
  if (!dragUid) return; e.preventDefault();
  const th = e.target.closest('.th'); thumbs.querySelectorAll('.over-top,.over-bot').forEach(t => t.classList.remove('over-top', 'over-bot'));
  if (th) { const r = th.getBoundingClientRect(); th.classList.add(e.clientY < r.top + r.height / 2 ? 'over-top' : 'over-bot'); }
});
thumbs.addEventListener('dragend', () => { dragUid = null; thumbs.querySelectorAll('.over-top,.over-bot').forEach(t => t.classList.remove('over-top', 'over-bot')); });
thumbs.addEventListener('drop', async e => {
  if (!dragUid) return; e.preventDefault(); e.stopPropagation();
  const th = e.target.closest('.th'); const from = S.pages.findIndex(p => p.uid === dragUid); const id = dragUid; dragUid = null;
  if (!th || th.dataset.uid === id) return buildThumbs();
  const after = th.classList.contains('over-bot');
  snap(); const [pg] = S.pages.splice(from, 1);
  let to = S.pages.findIndex(p => p.uid === th.dataset.uid) + (after ? 1 : 0);
  S.pages.splice(to, 0, pg); S.cur = to; await buildViewer(true);
});

// ---------- Seitenaktionen ----------
const targets = () => S.picked.size ? S.pages.filter(p => S.picked.has(p.uid)) : [curPage()].filter(Boolean);
let blankSrc = null;
async function pageAct(act) {
  const ts = targets(); if (!ts.length) return;
  if (act === 'rotl' || act === 'rotr') { snap(); ts.forEach(p => p.rot = norm(p.rot + (act === 'rotr' ? 90 : -90))); await buildViewer(true); }
  else if (act === 'del') {
    if (ts.length >= S.pages.length) return toast('Mindestens eine Seite muss bleiben.');
    snap(); const set = new Set(ts.map(p => p.uid)); S.pages = S.pages.filter(p => !set.has(p.uid)); S.picked.clear(); S.sel = null;
    await buildViewer(true); toast(`${set.size} Seite${set.size > 1 ? 'n' : ''} gelöscht — Strg+Z macht es rückgängig.`);
  }
  else if (act === 'up' || act === 'down') {
    const idx = ts.map(p => S.pages.indexOf(p)).sort((a, b) => a - b);
    if (act === 'up' ? idx[0] === 0 : idx[idx.length - 1] === S.pages.length - 1) return;
    snap(); const order = act === 'up' ? idx : idx.reverse();
    for (const i of order) { const j = act === 'up' ? i - 1 : i + 1; [S.pages[i], S.pages[j]] = [S.pages[j], S.pages[i]]; }
    S.cur = S.pages.indexOf(ts[0]); await buildViewer(true);
  }
  else if (act === 'dup') {
    snap(); for (const p of [...ts].reverse()) { const i = S.pages.indexOf(p); S.pages.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(p)), uid: uid() }); }
    await buildViewer(true);
  }
  else if (act === 'blank') {
    if (!blankSrc) { const d = await PDFDocument.create(); const p = curPage(); const v = V.get(p.uid); const vp = v.pg.getViewport({ scale: 1, rotation: 0 }); d.addPage([vp.width, vp.height]); blankSrc = await addSource(await d.save(), 'Leere Seite'); }
    snap(); S.pages.splice(S.cur + 1, 0, { uid: uid(), src: blankSrc.id, idx: 0, rot: 0, ann: [] }); S.cur++; await buildViewer(true);
  }
  else if (act === 'extract') {
    const nums = ts.map(p => S.pages.indexOf(p) + 1);
    await exportPdf(ts, baseName() + '-Seite' + (nums.length > 1 ? 'n-' + nums.join('-') : '-' + nums[0]) + '.pdf');
  }
}
document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => pageAct(b.dataset.act));

// ---------- Suche ----------
async function pageText(p) {
  const key = p.src + ':' + p.idx;
  if (S.texts.has(key)) return S.texts.get(key);
  const pg = await getPg(S.sources.get(p.src), p.idx);
  const tc = await pg.getTextContent();
  let str = ''; const items = [];
  for (const it of tc.items) { if (!('str' in it)) continue; items.push({ s: str.length, e: str.length + it.str.length, it }); str += it.str + (it.hasEOL ? '\n' : ''); }
  const r = { str, items }; S.texts.set(key, r); return r;
}
function clearHits() { const old = [...S.hits.keys()]; S.hits.clear(); S.hitList = []; S.hitCur = -1; old.forEach(redraw); $('s-res').textContent = ''; $('s-info').textContent = ''; }
$('s-form').addEventListener('submit', async e => {
  e.preventDefault(); clearHits();
  const q = $('s-q').value.trim(); if (!q) return;
  $('s-info').textContent = 'Suche läuft …';
  const ql = q.toLowerCase(), res = [];
  for (const p of S.pages) {
    const { str, items } = await pageText(p), low = str.toLowerCase();
    let at = low.indexOf(ql);
    while (at >= 0 && res.length < 500) {
      const end = at + ql.length, rects = [];
      for (const { s, e: ie, it } of items) {
        if (ie <= at || s >= end || !it.str.length) continue;
        const [a, b, c, d, x, y] = it.transform, h = Math.hypot(c, d) || it.height, len = it.str.length;
        const ls = Math.max(at, s) - s, le = Math.min(end, ie) - s;
        rects.push({ x: x + it.width * ls / len, y: y - h * 0.22, w: it.width * (le - ls) / len, h: h * 1.18 });
      }
      if (rects.length) {
        const hit = { p, rect: rects[0], snip: str.slice(Math.max(0, at - 30), end + 40).replace(/\s+/g, ' '), q };
        res.push(hit); if (!S.hits.has(p.uid)) S.hits.set(p.uid, []); S.hits.get(p.uid).push(...rects); hit.all = rects;
      }
      at = low.indexOf(ql, end);
    }
  }
  S.hitList = res.map(r => r.rect);
  $('s-info').textContent = res.length ? `${res.length}${res.length >= 500 ? '+' : ''} Treffer` : (S.pages.length && !(await pageText(S.pages[0])).str.trim() ? 'Kein Text gefunden. Gescannte Seiten enthalten oft nur ein Bild ohne Text.' : 'Keine Treffer.');
  $('s-res').innerHTML = res.map((r, i) => `<li data-i="${i}"><b>Seite ${S.pages.indexOf(r.p) + 1}</b>${esc(r.snip).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), m => `<mark>${m}</mark>`)}</li>`).join('');
  S.hits.forEach((_, u) => redraw(u));
  if (res.length) goHit(0, res);
  S._res = res;
});
function goHit(i, res = S._res) {
  const r = res[i]; if (!r) return;
  const prev = S.hitList[S.hitCur] && res[S.hitCur]?.p.uid;
  S.hitCur = i; const v = V.get(r.p.uid);
  const [vx, vy] = v.vp.convertToViewportPoint(r.rect.x, r.rect.y + r.rect.h);
  view.scrollTo({ top: v.el.offsetTop + vy - view.clientHeight / 3, left: Math.max(0, v.el.offsetLeft + vx - view.clientWidth / 2), behavior: 'smooth' });
  if (prev) redraw(prev); drawOv(v);
  document.querySelectorAll('#s-res li').forEach((li, k) => li.classList.toggle('on', k === i));
}
$('s-res').addEventListener('click', e => { const li = e.target.closest('li'); if (li) goHit(+li.dataset.i); });

// ---------- Formulare ----------
async function readFields(src) {
  src.fields = [];
  const lib = await loadLib(src); if (!lib) return;
  try {
    for (const f of lib.getForm().getFields()) {
      const name = f.getName(); let d = null;
      if (f instanceof PDFTextField) d = { kind: 'text', value: f.getText() || '', multi: f.isMultiline() };
      else if (f instanceof PDFCheckBox) d = { kind: 'check', value: f.isChecked() };
      else if (f instanceof PDFDropdown) d = { kind: 'select', value: f.getSelected()[0] || '', options: f.getOptions() };
      else if (f instanceof PDFOptionList) d = { kind: 'select', value: f.getSelected()[0] || '', options: f.getOptions() };
      else if (f instanceof PDFRadioGroup) d = { kind: 'select', value: f.getSelected() || '', options: f.getOptions() };
      if (d) { d.name = name; d.ro = f.isReadOnly(); src.fields.push(d); }
    }
  } catch (e) { console.warn(e); }
}
function renderForm() {
  const box = $('f-list'); const srcs = [...S.sources.values()].filter(s => s.fields.length && S.pages.some(p => p.src === s.id));
  if (!srcs.length) { box.innerHTML = '<p class="hint">Dieses Dokument hat keine Formularfelder. Mit Text, Datum, Haken und Unterschrift lässt sich trotzdem jede PDF ausfüllen.</p>'; return; }
  box.innerHTML = srcs.map(s => `<form data-src="${s.id}"><h3>${esc(s.name)}</h3>${s.fields.map((f, i) => {
    const lab = esc(f.name.replace(/[_.]+/g, ' ')), dis = f.ro ? ' disabled' : '', id = `ff-${s.id}-${i}`;
    if (f.kind === 'check') return `<label class="chk"><input type="checkbox" id="${id}" data-i="${i}"${f.value ? ' checked' : ''}${dis}> ${lab}</label>`;
    if (f.kind === 'select') return `<label class="fld">${lab}<select id="${id}" data-i="${i}"${dis}><option value=""></option>${f.options.map(o => `<option${o === f.value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    if (f.multi) return `<label class="fld">${lab}<textarea id="${id}" data-i="${i}"${dis}>${esc(f.value)}</textarea></label>`;
    return `<label class="fld">${lab}<input id="${id}" data-i="${i}" value="${esc(f.value)}"${dis}></label>`;
  }).join('')}<button class="pri wide">Werte ins Dokument übernehmen</button><p class="hint">Die Felder bleiben in der gespeicherten PDF ausfüllbar, solange nur diese Datei bearbeitet wird.</p></form>`).join('');
  box.querySelectorAll('form').forEach(fm => fm.addEventListener('submit', async e => {
    e.preventDefault(); const src = S.sources.get(fm.dataset.src);
    try {
      const lib = await PDFDocument.load(src.bytes, { updateMetadata: false }); const form = lib.getForm();
      fm.querySelectorAll('[data-i]').forEach(el => {
        const d = src.fields[+el.dataset.i]; if (d.ro) return; const f = form.getField(d.name);
        if (d.kind === 'check') el.checked ? f.check() : f.uncheck();
        else if (d.kind === 'select') { if (el.value) f.select(el.value); else if (f.clear) f.clear(); }
        else f.setText(el.value);
      });
      const bytes = await lib.save();
      src.pdf.destroy(); src.bytes = bytes; src.pdf = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; src.cache = [];
      [...S.texts.keys()].filter(k => k.startsWith(src.id + ':')).forEach(k => S.texts.delete(k));
      await readFields(src); setDirty(); await buildViewer(true); renderForm(); toast('Formularwerte übernommen.');
    } catch (err) { console.error(err); toast('Werte konnten nicht übernommen werden (Sonderzeichen?).'); }
  }));
}

// ---------- Speichern ----------
const hex = c => { const n = parseInt(c.slice(1), 16); return rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
function safe(font, s) { return [...s].map(ch => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join(''); }
async function rasterPage(out, p, withAnn) {
  const pg = await getPg(S.sources.get(p.src), p.idx);
  const vp1 = pg.getViewport({ scale: 1, rotation: 0 }), vp = pg.getViewport({ scale: 2.5, rotation: 0 });
  const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
  if (withAnn) { ctx.setTransform(...vp.transform); for (const a of p.ann) paintAnn(ctx, a); }
  const bytes = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
  const img = await out.embedJpg(bytes);
  const [x0, y0] = pg.view;
  const page = out.addPage([vp1.width, vp1.height]); page.setMediaBox(x0, y0, vp1.width, vp1.height);
  page.drawImage(img, { x: x0, y: y0, width: vp1.width, height: vp1.height }); page.setRotation(degrees(pg.rotate));
  return page;
}
async function drawLib(out, page, a, font, imgs) {
  const col = a.c ? hex(a.c) : undefined;
  if (a.t === 'text') lines(a).forEach((l, k) => { const [ox, oy] = rot(0, -k * a.s * 1.2, a.r); page.drawText(safe(font, l), { x: a.x + ox, y: a.y + oy, size: a.s, font, color: col, rotate: degrees(a.r || 0) }); });
  else if (a.t === 'hl') page.drawRectangle({ x: a.x, y: a.y, width: a.w, height: a.h, color: col, opacity: 0.4, blendMode: BlendMode.Multiply });
  else if (a.t === 'cover') page.drawRectangle({ x: a.x, y: a.y, width: a.w, height: a.h, color: rgb(1, 1, 1) });
  else if (a.t === 'rect') page.drawRectangle({ x: a.x, y: a.y, width: a.w, height: a.h, borderColor: col, borderWidth: a.lw });
  else if (a.t === 'ink') for (const st of a.st) {
    if (st.length === 1) page.drawCircle({ x: st[0][0], y: st[0][1], size: a.lw / 2, color: col });
    else page.drawSvgPath(st.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${(-y).toFixed(2)}`).join(' '), { x: 0, y: 0, borderColor: col, borderWidth: a.lw, borderLineCap: LineCapStyle.Round });
  }
  else if (a.t === 'img') {
    const im = S.images.get(a.id); if (!im) return;
    if (!imgs.has(a.id)) imgs.set(a.id, im.kind === 'png' ? await out.embedPng(im.bytes) : await out.embedJpg(im.bytes));
    const R = a.r || 0, sw = R % 180 ? a.h : a.w, sh = R % 180 ? a.w : a.h;
    const [ox, oy] = rot(-sw / 2, -sh / 2, R);
    page.drawImage(imgs.get(a.id), { x: a.x + a.w / 2 + ox, y: a.y + a.h / 2 + oy, width: sw, height: sh, rotate: degrees(R) });
  }
}
async function buildPdf(list) {
  const redact = $('o-redact').checked;
  const raster = p => redact && p.ann.some(a => a.t === 'cover');
  const ids = [...new Set(list.map(p => p.src))];
  const libs = new Map(); for (const id of ids) libs.set(id, await loadLib(S.sources.get(id)));
  const single = ids.length === 1 && libs.get(ids[0]) && new Set(list.map(p => p.idx)).size === list.length && !list.some(raster);
  let out, tgt = [];
  if (single) {
    // Eine Quelle: Seiten in der Originaldatei umordnen, damit Formulare, Links und Lesezeichen erhalten bleiben
    out = libs.get(ids[0]); const all = out.getPages();
    for (let i = all.length - 1; i >= 0; i--) out.removePage(i);
    for (const p of list) { out.addPage(all[p.idx]); tgt.push(all[p.idx]); }
  } else {
    out = await PDFDocument.create();
    for (const p of list) {
      const lib = libs.get(p.src);
      if (!lib || raster(p)) { tgt.push(await rasterPage(out, p, raster(p))); continue; }
      if (!lib._flat) { try { const f = lib.getForm(); if (f.getFields().length) f.flatten(); } catch {} lib._flat = true; }
      const [cp] = await out.copyPages(lib, [p.idx]); out.addPage(cp); tgt.push(cp);
    }
  }
  const font = await out.embedFont(StandardFonts.Helvetica), imgs = new Map();
  for (let k = 0; k < list.length; k++) {
    const p = list[k], t = tgt[k];
    if (p.rot) t.setRotation(degrees(norm(t.getRotation().angle + p.rot)));
    if (!raster(p)) for (const a of p.ann) await drawLib(out, t, a, font, imgs);
  }
  const title = $('m-title').value.trim(), author = $('m-author').value.trim();
  if (title) out.setTitle(title); if (author) out.setAuthor(author);
  out.setProducer('Papyra PDF-Werkstatt'); out.setModificationDate(new Date());
  return out.save();
}
let dl = null;
window.claude?.use?.('downloads').then(d => { dl = d; }).catch(() => {});
async function saveFile(name, data) {
  if (dl) {
    try { await dl.save({ filename: name, data: new Blob([data]) }); toast(`„${name}“ gespeichert.`); return true; }
    catch (e) { toast(e?.code === 'declined' ? 'Speichern abgebrochen.' : 'Speichern war nicht möglich.'); return false; }
  }
  if (IN_CLAUDE) { toast('Speichern ist in dieser Ansicht nicht verfügbar.'); return false; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
const baseName = () => S.name.replace(/\.pdf$/i, '');
async function exportPdf(list, name) {
  closeEditor(true);
  const b = $('b-save'); b.disabled = true; const old = b.textContent; b.textContent = 'Speichert …';
  try { const bytes = await buildPdf(list); return await saveFile(name, bytes); }
  catch (e) { console.error(e); toast('PDF konnte nicht erstellt werden.'); return false; }
  finally { b.disabled = false; b.textContent = old; }
}
async function save() {
  if (!S.pages.length) return;
  const name = S.dirty || S.sample ? baseName().replace(/-bearbeitet$/, '') + '-bearbeitet.pdf' : S.name;
  if (await exportPdf(S.pages, name)) setDirty(false);
}
// Drucken über Seitenbilder in einem unsichtbaren Rahmen: klappt im Browser, in der Windows-App und auf dem iPhone gleich.
async function print() {
  closeEditor(true);
  const b = $('b-print'); b.disabled = true;
  try {
    const bytes = await buildPdf(S.pages);
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const imgs = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 150 / 72 }), c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      imgs.push({ url: URL.createObjectURL(await new Promise(r => c.toBlob(r, 'image/png'))), land: vp.width > vp.height });
    }
    doc.destroy();
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.append(f);
    const d = f.contentDocument;
    d.open(); d.write(`<!DOCTYPE html><html><head><title>${esc(S.name)}</title><style>@page{margin:0}html,body{margin:0}img{display:block;width:100%;height:auto;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>${imgs.map(i => `<img src="${i.url}">`).join('')}</body></html>`); d.close();
    await Promise.all([...d.images].map(im => im.decode().catch(() => {})));
    f.contentWindow.focus(); f.contentWindow.print();
    setTimeout(() => { f.remove(); imgs.forEach(i => URL.revokeObjectURL(i.url)); }, 60000);
  } catch (e) { console.error(e); toast('Drucken war nicht möglich.'); }
  finally { b.disabled = false; }
}
$('b-text').onclick = async () => {
  let out = '';
  for (const [i, p] of S.pages.entries()) out += `--- Seite ${i + 1} ---\n${(await pageText(p)).str.trim()}\n\n`;
  saveFile(baseName() + '.txt', out);
};

// ---------- Dokument-Infos ----------
function renderStats() {
  const p = curPage(); const v = p && V.get(p.uid); if (!v) return;
  const b = v.pg.getViewport({ scale: 1, rotation: v.R });
  const mm = x => Math.round(x / 72 * 25.4);
  const n = S.pages.reduce((s, p) => s + p.ann.length, 0);
  const rows = [['Seiten', S.pages.length], ['Aktuelle Seite', `${mm(b.width)} × ${mm(b.height)} mm`], ['Anmerkungen', n],
    ['Dateien', [...new Set(S.pages.map(p => S.sources.get(p.src).name))].join(', ')]];
  $('stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
}

// ---------- Bedienung ----------
$('b-open').onclick = () => $('f-open').click();
$('b-add').onclick = () => $('f-add').click();
$('f-open').onchange = e => { handleFiles(e.target.files, 'new'); e.target.value = ''; };
$('f-add').onchange = e => { handleFiles(e.target.files, 'append'); e.target.value = ''; };
$('b-save').onclick = save;
$('b-print').onclick = print;
if (IN_CLAUDE) $('b-print').hidden = true;
$('b-undo').onclick = undo; $('b-redo').onclick = redo;
$('z-in').onclick = () => zoomStep(1); $('z-out').onclick = () => zoomStep(-1);
$('z-sel').onchange = e => { const v = e.target.value; if (v === 'fit' || v === 'page') { S.zmode = v; applyZoomMode(); } else if (v !== 'custom') setZoom(+v); };
$('pg-in').addEventListener('change', e => { const n = parseInt(e.target.value, 10); if (n >= 1 && n <= S.pages.length) jump(n - 1); else e.target.value = S.cur + 1; });
$('b-side').onclick = () => { const s = $('side'); matchMedia('(max-width:760px)').matches ? s.classList.toggle('open') : s.classList.toggle('closed'); setTimeout(() => S.zmode !== 'custom' && applyZoomMode(), 0); };
document.querySelectorAll('.side .tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.side .tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.side .tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'search') $('s-q').focus();
});
view.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1); }, { passive: false });
let rT; new ResizeObserver(() => { clearTimeout(rT); rT = setTimeout(() => { if (S.zmode !== 'custom') applyZoomMode(); }, 150); }).observe(view);

// Ablegen von Dateien
let dragDepth = 0;
const isFileDrag = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (isFileDrag(e)) { dragDepth++; $('drop').hidden = false; } });
addEventListener('dragleave', e => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => { if (isFileDrag(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!isFileDrag(e)) return; e.preventDefault(); dragDepth = 0; $('drop').hidden = true;
  handleFiles(e.dataTransfer.files, S.pages.length && !S.sample ? 'append' : 'new');
});

addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 's' && !e.target.closest('dialog')) { e.preventDefault(); save(); return; }
  if (e.target.closest('input,textarea,select,dialog')) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'o') { e.preventDefault(); $('f-open').click(); return; }
  if (mod && k === 'f') { e.preventDefault(); document.querySelector('[data-tab=search]').click(); return; }
  if (mod && (k === '+' || k === '=')) { e.preventDefault(); zoomStep(1); return; }
  if (mod && k === '-') { e.preventDefault(); zoomStep(-1); return; }
  if (mod) return;
  if ((k === 'delete' || k === 'backspace') && S.sel) { e.preventDefault(); const p = pageOf(S.sel.uid); snap(); p.ann.splice(S.sel.i, 1); const u = S.sel.uid; select(null); redraw(u); thumbLater(u); return; }
  if (k === 'escape') { S.stamp = null; S.draft = null; drag = null; setTool('select'); select(null); return; }
  if (S.sel && k.startsWith('arrow')) {
    e.preventDefault(); const a = pageOf(S.sel.uid).ann[S.sel.i], d = e.shiftKey ? 10 : 1;
    const [dx, dy] = { arrowleft: [-d, 0], arrowright: [d, 0], arrowup: [0, d], arrowdown: [0, -d] }[k];
    const v = V.get(S.sel.uid), [ox, oy] = v.vp.convertToPdfPoint(0, 0), [px, py] = v.vp.convertToPdfPoint(dx, -dy);
    snap(); moveAnn(a, px - ox, py - oy); redraw(S.sel.uid); thumbLater(S.sel.uid); return;
  }
  if (k === 'pagedown' || k === 'pageup') return;
  const t = TOOLS.find(t => t[2].toLowerCase() === k); if (t) setTool(t[0]);
});
addEventListener('beforeunload', e => { if (S.dirty && !S.sample) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Beispieldokument ----------
async function sampleBytes() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica), b = await d.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.07), mut = rgb(0.36, 0.41, 0.44), acc = rgb(0.18, 0.435, 0.557);
  const W = 595.28, H = 841.89, L = 64;
  const p = d.addPage([W, H]);
  const t = (pg, s, x, y, size = 10.5, font = f, color = ink) => pg.drawText(s, { x, y, size, font, color });
  p.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: acc });
  t(p, 'Holzwerk Lindner GmbH', L, H - 70, 12, b);
  t(p, 'Am Sägewerk 4 · 79110 Freiburg · info@holzwerk-lindner.example', L, H - 86, 9, f, mut);
  t(p, 'Auftragsbestätigung', L, H - 150, 24, b);
  t(p, 'Nr. 2026-0418  ·  Freiburg, 14. Dezember 2026', L, H - 172, 10.5, f, mut);
  const para = ['Sehr geehrte Damen und Herren,', '', 'vielen Dank für Ihren Auftrag. Wir bestätigen die folgenden Positionen zu den', 'genannten Preisen. Bitte prüfen Sie die Angaben, ergänzen Sie Ihre Daten unten', 'und senden Sie uns das unterschriebene Dokument zurück.'];
  para.forEach((l, i) => t(p, l, L, H - 215 - i * 15));
  const rows = [['Pos.', 'Beschreibung', 'Menge', 'Betrag'], ['1', 'Eichentisch massiv, 200 × 95 cm, geölt', '1', '2.480,00 €'], ['2', 'Sitzbank Eiche, 180 cm', '2', '1.360,00 €'], ['3', 'Lieferung und Aufbau', '1', '190,00 €']];
  let y = H - 320;
  rows.forEach((r, i) => {
    if (i === 0) p.drawRectangle({ x: L - 6, y: y - 6, width: W - 2 * L + 12, height: 22, color: rgb(0.89, 0.925, 0.94) });
    const fo = i === 0 ? b : f; t(p, r[0], L, y, 10, fo); t(p, r[1], L + 40, y, 10, fo); t(p, r[2], W - L - 140, y, 10, fo);
    t(p, r[3], W - L - fo.widthOfTextAtSize(r[3], 10), y, 10, fo);
    y -= 26; p.drawLine({ start: { x: L - 6, y: y + 14 }, end: { x: W - L + 6, y: y + 14 }, thickness: 0.5, color: rgb(0.8, 0.84, 0.86) });
  });
  const tot = 'Summe brutto  4.030,00 €'; t(p, tot, W - L - b.widthOfTextAtSize(tot, 11), y - 6, 11, b);
  t(p, 'Ihre Angaben', L, H - 520, 13, b);
  const form = d.getForm();
  const fieldRow = (label, name, yy) => { t(p, label, L, yy + 6, 10, f, mut); const tf = form.createTextField(name); tf.addToPage(p, { x: L + 120, y: yy, width: 280, height: 22, borderColor: rgb(0.75, 0.8, 0.83), borderWidth: 1 }); };
  fieldRow('Name / Firma', 'Name', H - 560); fieldRow('Lieferanschrift', 'Lieferanschrift', H - 592); fieldRow('Wunschtermin', 'Wunschtermin', H - 624);
  const cb = form.createCheckBox('AGB'); cb.addToPage(p, { x: L, y: H - 662, width: 14, height: 14, borderColor: rgb(0.5, 0.55, 0.58), borderWidth: 1 });
  t(p, 'Ich habe die Lieferbedingungen auf Seite 2 gelesen.', L + 22, H - 659, 10);
  p.drawLine({ start: { x: L, y: 130 }, end: { x: L + 200, y: 130 }, thickness: 0.7, color: mut });
  p.drawLine({ start: { x: W - L - 200, y: 130 }, end: { x: W - L, y: 130 }, thickness: 0.7, color: mut });
  t(p, 'Ort, Datum', L, 116, 9, f, mut); t(p, 'Unterschrift', W - L - 200, 116, 9, f, mut);
  t(p, 'Seite 1 von 2', W - L - f.widthOfTextAtSize('Seite 1 von 2', 8), 40, 8, f, mut);
  const q = d.addPage([W, H]);
  q.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: acc });
  t(q, 'Lieferbedingungen', L, H - 90, 20, b);
  const terms = [['Lieferzeit', 'Die Fertigung beginnt nach Eingang der unterschriebenen Bestätigung. Die übliche', 'Lieferzeit beträgt sechs bis acht Wochen.'],
    ['Zahlung', 'Die Hälfte des Betrags ist bei Auftrag fällig, der Rest nach Lieferung und Aufbau,', 'jeweils innerhalb von 14 Tagen ohne Abzug.'],
    ['Holz und Oberfläche', 'Massivholz arbeitet. Feine Risse, Farbunterschiede und Astbilder sind Merkmale', 'des Materials und kein Mangel.'],
    ['Pflege', 'Geölte Flächen alle sechs bis zwölf Monate mit Pflegeöl nachbehandeln. Nicht mit', 'scharfen Reinigern behandeln.']];
  y = H - 135;
  for (const [h, ...ls] of terms) { t(q, h, L, y, 11.5, b); y -= 18; for (const l of ls) { t(q, l, L, y); y -= 15; } y -= 16; }
  t(q, 'Seite 2 von 2', W - L - f.widthOfTextAtSize('Seite 2 von 2', 8), 40, 8, f, mut);
  d.setTitle('Auftragsbestätigung 2026-0418'); d.setAuthor('Holzwerk Lindner GmbH');
  return d.save();
}

// ---------- Start ----------
buildTools(); setTool('select'); updateUndo();
try {
  const src = await addSource(await sampleBytes(), 'beispiel-auftrag.pdf');
  S.pages = Array.from({ length: src.pdf.numPages }, (_, i) => ({ uid: uid(), src: src.id, idx: i, rot: 0, ann: [] }));
  S.name = 'beispiel-auftrag.pdf'; S.sample = true; setDirty(false);
  $('m-title').value = 'Auftragsbestätigung 2026-0418'; $('m-author').value = 'Holzwerk Lindner GmbH';
  await buildViewer(); applyZoomMode(); view.scrollTop = 0; renderForm();
  toast('Beispieldokument geladen — öffnen Sie Ihre eigene PDF oder ziehen Sie sie hierher.');
} catch (e) { console.error(e); pagesEl.innerHTML = '<p class="loading">Start fehlgeschlagen. Bitte Seite neu laden.</p>'; }
window.__papyra = S;

// Windows-App: Dateien, die per Doppelklick oder „Öffnen mit“ kommen
window.papyraDesktop?.onOpenFiles(list => handleFiles(list.map(f => new File([f.data], f.name, { type: 'application/pdf' })), S.sample || !S.pages.length ? 'new' : 'append'));
// Installierte Web-App (iPhone, iPad, Android, Chrome): offline-fähig machen
if ('serviceWorker' in navigator && !IN_CLAUDE && !window.papyraDesktop && (location.protocol === 'https:' || location.hostname === 'localhost'))
  navigator.serviceWorker.register('sw.js').catch(() => {});
// Als Standard-PDF-Programm einer installierten Web-App geöffnete Dateien
window.launchQueue?.setConsumer(async p => { if (p.files?.length) handleFiles(await Promise.all(p.files.map(h => h.getFile())), 'new'); });
