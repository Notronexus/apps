// PDF-Kern: kapselt MuPDF (WASM). Läuft im Worker und zum Testen in Node.
import * as mupdf from './lib/mupdf.js';

const RGB = mupdf.ColorSpace.DeviceRGB;
let doc = null;
let textCache = new Map();
// Original + Liste der Änderungen: Grundlage für Rückgängig nach dem Speichern
let base = null, pass, log = [], pos = 0, stale = false;
let root = 0, point = null; // Stand, ab dem das offene Dokument ein Journal hat; letzter Speicherstand
let group = 0; // zusammengehörige Schritte (z. B. Übersetzung über viele Seiten) gemeinsam rückgängig
const fontCache = new Map();

const need = () => { if (!doc) throw new Error('Kein PDF geöffnet'); return doc; };
let scan = null; // Bildanalyse der zuletzt bearbeiteten Seite
const touch = p => { scan = null; if (p === undefined) textCache.clear(); else textCache.delete(p); };

// Jede Änderung läuft als ein Journalschritt, damit Rückgängig/Wiederholen stimmt.
function step(name, fn) {
  need().beginOperation(name);
  try { const r = fn(); doc.endOperation(); return r; }
  catch (e) { try { doc.abandonOperation(); } catch {} textCache.clear(); throw e; }
}

function info() {
  const n = need().countPages(), pages = [];
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i), b = p.getBounds();
    pages.push({ w: b[2] - b[0], h: b[3] - b[1] });
    p.destroy();
  }
  return { pages, ...state() };
}
const state = () => ({ canUndo: pos > 0, canRedo: pos < log.length });

function outline() {
  const conv = l => (l || []).map(o => ({ title: o.title || '', page: o.page ?? -1, down: conv(o.down) }));
  try { return conv(need().loadOutline()); } catch { return []; }
}

function open(bytes, password) {
  const d = mupdf.Document.openDocument(bytes, 'application/pdf');
  if (d.needsPassword() && !d.authenticatePassword(password || ''))
    return { needsPassword: true, wrong: !!password };
  const p = d.asPDF();
  if (!p) throw new Error('Das ist keine PDF-Datei');
  p.countPages();
  if (doc && doc !== p) doc.destroy();
  doc = p;
  base = bytes; pass = password; log = []; pos = 0; stale = false; root = 0; point = null;
  textCache.clear(); scan = null;
  doc.enableJournal();
  return { ...info(), outline: outline() };
}

/* ---------- Anzeige ---------- */
function render(i, scale) {
  const page = need().loadPage(i), b = page.getBounds();
  const w = Math.max(1, Math.round((b[2] - b[0]) * scale)), h = Math.max(1, Math.round((b[3] - b[1]) * scale));
  const pix = new mupdf.Pixmap(RGB, [0, 0, w, h], true);
  pix.clear(255);
  const m = [scale, 0, 0, scale, -b[0] * scale, -b[1] * scale];
  const dev = new mupdf.DrawDevice(m, pix);
  page.run(dev, mupdf.Matrix.identity);
  dev.close();
  const data = new Uint8ClampedArray(pix.getPixels());
  dev.destroy(); pix.destroy(); page.destroy();
  return { w, h, data };
}

const hex = c => {
  if (!c || !c.length) return '#000000';
  let [r, g, b] = c.length === 1 ? [c[0], c[0], c[0]] : c.length === 3 ? c
    : [(1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3])];
  return '#' + [r, g, b].map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
};
const unhex = s => [1, 3, 5].map(k => parseInt(s.slice(k, k + 2), 16) / 255);

// Zeilen mit Wörtern, dazu Kanten von Linien/Bildern als Grenzen für den Textsatz.
function pageText(i) {
  if (textCache.has(i)) return textCache.get(i);
  const page = need().loadPage(i), b = page.getBounds();
  const st = page.toStructuredText('preserve-whitespace,preserve-ligatures,preserve-images,vectors');
  const lines = [], edges = [], images = [];
  let block = -1, L = null;
  st.walk({
    onImageBlock(r) { edges.push([r[0], r[1], r[2], r[3]]); images.push([r[0], r[1], r[2], r[3]]); },
    onVector(r) { edges.push([r[0], r[1], r[2], r[3]]); },
    beginTextBlock() { block++; },
    beginLine(r, wmode, dir) { L = { block, dir: [dir[0], dir[1]], chars: [] }; },
    onChar(c, o, font, size, q, color) {
      const name = font.getName();
      L.chars.push({ c, x: o[0], y: o[1], x0: Math.min(q[0], q[4]), x1: Math.max(q[2], q[6]), y0: Math.min(q[1], q[3], q[5], q[7]), y1: Math.max(q[1], q[3], q[5], q[7]), q, size,
        bold: font.isBold() || /bold|black|heavy|semibold|demi/i.test(name), italic: font.isItalic() || /ital|obli/i.test(name),
        serif: font.isSerif() && !/helv|arial|sans|calibri|verdana|roboto|heros|segoe|tahoma|myriad|frutiger|univers|gothic|inter|lato|futura|gill|swiss/i.test(name) || /times|serif(?!a)|georgia|garamond|roman/i.test(name) && !/sans/i.test(name),
        mono: font.isMono() || /cour|mono|consol/i.test(name), color: hex(color) });
    },
    endLine() {
      while (L.chars.length && !L.chars[L.chars.length - 1].c.trim()) L.chars.pop();
      while (L.chars.length && !L.chars[0].c.trim()) L.chars.shift();
      if (L.chars.length) lines.push(L);
      L = null;
    },
  });
  st.destroy(); page.destroy();
  const out = { ox: b[0], oy: b[1], w: b[2] - b[0], h: b[3] - b[1], edges, images, lines: lines.map(finishLine) };
  textCache.set(i, out);
  return out;
}

function majority(chars, key) {
  const n = new Map();
  for (const c of chars) if (c.c.trim()) n.set(c[key], (n.get(c[key]) || 0) + 1);
  let best, m = -1;
  for (const [k, v] of n) if (v > m) { m = v; best = k; }
  return best;
}
const styleOf = chars => ({ size: majority(chars, 'size') || 10, bold: !!majority(chars, 'bold'), italic: !!majority(chars, 'italic'),
  serif: !!majority(chars, 'serif'), mono: !!majority(chars, 'mono'), color: majority(chars, 'color') || '#000000' });

function finishLine(L) {
  const ch = L.chars;
  return { block: L.block, dir: L.dir, chars: ch, text: ch.map(c => c.c).join(''), base: ch[0].y,
    x0: Math.min(...ch.map(c => c.x0)), x1: Math.max(...ch.map(c => c.x1)), y0: Math.min(...ch.map(c => c.y0)), y1: Math.max(...ch.map(c => c.y1)), style: styleOf(ch) };
}

// Für die Auswahlebene: ein Span je Wort inkl. folgendem Leerzeichen.
function textLayer(i) {
  const t = pageText(i);
  return { lines: t.lines.map(l => {
    const horiz = Math.abs(l.dir[1]) < 0.01 && l.dir[0] > 0;
    const words = [];
    let w = null;
    for (const c of l.chars) {
      if (!w || (w.sp && c.c.trim())) { w = { t: '', x0: c.x0, x1: c.x1, ox: c.q[4], oy: c.q[5], ex: c.q[6], ey: c.q[7], sp: false }; words.push(w); }
      w.t += c.c; w.x1 = Math.max(w.x1, c.x1); w.ex = c.q[6]; w.ey = c.q[7];
      if (!c.c.trim()) w.sp = true;
    }
    for (let k = 1; k < words.length; k++) if (words[k].x0 > words[k - 1].x0) words[k - 1].x1 = words[k].x0; // keine Überlappung der Auswahl
    const a = Math.atan2(l.dir[1], l.dir[0]);
    return { b: l.block, h: horiz, a, y0: l.y0 - t.oy, y1: l.y1 - t.oy, s: l.style.size,
      w: words.map(w => horiz ? [w.t, w.x0 - t.ox, w.x1 - w.x0] : [w.t, w.ox - t.ox, Math.hypot(w.ex - w.ox, w.ey - w.oy), w.oy - t.oy]) };
  }) };
}

/* ---------- Text, der (auch) im Seitenbild steckt ----------
   Gescannte und nachbearbeitete PDFs zeigen oft ein ganzseitiges Bild samt Schrift; der echte Text
   liegt unsichtbar darunter. Dann müssen die Buchstaben im Bild abgedeckt werden, Zeichnungen nicht. */
function pixels(i, scale, withText, clip) {
  const page = need().loadPage(i), b = page.getBounds();
  const c = clip || [0, 0, b[2] - b[0], b[3] - b[1]];
  const box = [Math.floor(c[0] * scale), Math.floor(c[1] * scale), Math.ceil(c[2] * scale), Math.ceil(c[3] * scale)];
  const pix = new mupdf.Pixmap(RGB, box, false); pix.clear(255);
  const d = new mupdf.DrawDevice([scale, 0, 0, scale, -b[0] * scale, -b[1] * scale], pix);
  if (withText) page.runPageContents(d, mupdf.Matrix.identity);
  else {
    const fw = {};
    for (const k of ['fillPath', 'strokePath', 'clipPath', 'clipStrokePath', 'fillShade', 'fillImage', 'fillImageMask', 'clipImageMask', 'popClip', 'beginMask', 'endMask', 'beginGroup', 'endGroup']) fw[k] = (...a) => d[k](...a);
    // Textclips durch einen leeren Clip ersetzen, damit popClip aufgeht
    fw.clipText = fw.clipStrokeText = () => { const p = new mupdf.Path(); p.rect(0, 0, 0, 0); d.clipPath(p, false, mupdf.Matrix.identity); };
    const js = new mupdf.Device(fw); page.runPageContents(js, mupdf.Matrix.identity); js.close(); js.destroy();
  }
  d.close();
  const out = { w: box[2] - box[0], h: box[3] - box[1], px: new Uint8Array(pix.getPixels()), stride: pix.getStride(), pix };
  d.destroy(); page.destroy();
  return out;
}

function analyse(i) {
  if (scan && scan.i === i) return scan;
  const t = pageText(i), hit = l => t.images.some(m => l.x0 > m[0] - 2 && l.x1 < m[2] + 2 && l.y0 > m[1] - 2 && l.y1 < m[3] + 2);
  const cand = t.lines.filter(l => Math.abs(l.dir[1]) < 0.01 && l.dir[0] > 0 && hit(l));
  scan = { i, on: new Map() };
  if (!cand.length) return scan;
  const sizes = cand.map(l => l.style.size).sort((a, b) => a - b), med = sizes[sizes.length >> 1];
  const k = Math.min(28 / med, Math.sqrt(12e6 / (t.w * t.h)));
  const A = pixels(i, k, false), B = pixels(i, k, true); A.pix.destroy(); B.pix.destroy();
  Object.assign(scan, { k, A });
  for (const l of cand) { const r = letters(l, t, A, B, k); if (r) scan.on.set(l, r); }
  return scan;
}

const dist = (p, o, c) => Math.max(Math.abs(p[o] - c[0]), Math.abs(p[o + 1] - c[1]), Math.abs(p[o + 2] - c[2]));

// Zusammenhängende Farbflecken in der Zeile: Buchstaben, runde Nummern, oder Teile einer Zeichnung
function letters(l, t, A, B, k) {
  const sz = l.style.size, core = [l.x0, Math.max(l.y0, l.base - sz * 1.05), l.x1, Math.min(l.y1, l.base + sz * 0.35)];
  const X0 = Math.max(0, Math.floor((core[0] - t.ox - sz * 0.3) * k)), X1 = Math.min(A.w, Math.ceil((core[2] - t.ox + sz * 2.2) * k));
  const Y0 = Math.max(0, Math.floor((core[1] - t.oy - sz * 0.35) * k)), Y1 = Math.min(A.h, Math.ceil((core[3] - t.oy + sz * 0.3) * k));
  const W = X1 - X0, H = Y1 - Y0; if (W < 3 || H < 3) return null;
  const hist = new Map();
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) { const o = y * A.stride + x * 3, q = (A.px[o] >> 4) << 8 | (A.px[o + 1] >> 4) << 4 | A.px[o + 2] >> 4; let h = hist.get(q); if (!h) hist.set(q, h = [0, 0, 0, 0]); h[0]++; h[1] += A.px[o]; h[2] += A.px[o + 1]; h[3] += A.px[o + 2]; }
  const m = [...hist.values()].sort((a, b) => b[0] - a[0])[0], bg = [m[1] / m[0], m[2] / m[0], m[3] / m[0]];
  // Ist die Schrift auch ohne den echten Text zu sehen?
  let a = 0, b = 0, df = 0; const ex = Math.min(X1, Math.ceil((core[2] - t.ox) * k));
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < ex; x++) { const o = y * A.stride + x * 3; if (dist(A.px, o, bg) > 60) a++; if (dist(B.px, o, bg) > 60) b++; if (Math.max(Math.abs(A.px[o] - B.px[o]), Math.abs(A.px[o + 1] - B.px[o + 1]), Math.abs(A.px[o + 2] - B.px[o + 2])) > 60) df++; }
  if (b < 8 || a < b * 0.6 || df > b * 0.2) return null;
  const seen = new Uint8Array(W * H), comps = [], stack = [];
  for (let s0 = 0; s0 < W * H; s0++) {
    if (seen[s0]) continue; seen[s0] = 1;
    if (dist(A.px, (Y0 + (s0 / W | 0)) * A.stride + (X0 + s0 % W) * 3, bg) <= 32) continue;
    const c = { x0: W, y0: H, x1: 0, y1: 0, n: 0, d: 0, c: [0, 0, 0] }; stack.push(s0);
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = p / W | 0, o = (Y0 + y) * A.stride + (X0 + x) * 3, dd = dist(A.px, o, bg);
      c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      if (dd > c.d) { c.d = dd; c.c = [A.px[o], A.px[o + 1], A.px[o + 2]]; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= W || v >= H) continue; const q = v * W + u; if (!seen[q]) { seen[q] = 1; if (dist(A.px, (Y0 + v) * A.stride + (X0 + u) * 3, bg) > 32) stack.push(q); } }
    }
    comps.push(c);
  }
  const px = sz * k, rects = [], marks = [], inks = [];
  const toPage = c => [(X0 + c.x0 - 1.5) / k, (Y0 + c.y0 - 1.5) / k, (X0 + c.x1 + 2.5) / k, (Y0 + c.y1 + 2.5) / k];
  for (const c of comps) {
    const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1, mid = (c.y0 + c.y1) / 2 + Y0, base = (l.base - t.oy) * k;
    // Was aus der Zeile hinausläuft, ist Rahmen oder Zeichnung und bleibt stehen
    if (c.x0 <= 0 || c.y0 <= 0 || c.x1 >= W - 1 || c.y1 >= H - 1) continue;
    const off = (fx, fy) => dist(A.px, (Y0 + c.y0 + Math.round(fy * (h - 1))) * A.stride + (X0 + c.x0 + Math.round(fx * (w - 1))) * 3, bg) <= 60;
    const round = [[.04, .04], [.96, .04], [.04, .96], [.96, .96]].every(p => off(...p)) && [[.5, .06], [.5, .94], [.06, .5], [.94, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]].every(p => !off(...p));
    if (round && h >= px * 0.85 && w / h > 0.85 && w / h < 1.18 && c.n / (w * h) > 0.52 && c.d > 90 && Math.abs(mid - (base - px * 0.36)) < px * 0.35) { marks.push(toPage(c)); continue; }
    if (w > px * 3 && h < px * 0.25) continue; // Linie
    const r = toPage(c); if (r[0] > core[2] - t.ox + sz * 0.35) continue; // rechts neben der Zeile
    rects.push(r); if (h > px * 0.3) inks.push(c);
  }
  // Nummern innerhalb der Zeile oder direkt an ihrem Ende
  const keep = marks.filter(q => q[0] < core[2] - t.ox + sz * 1.2);
  const ink = inks.sort((p, q) => q.d - p.d)[inks.length >> 2];
  const inner = rects.filter(r => !keep.some(q => r[0] >= q[0] - 1 && r[2] <= q[2] + 1 && r[1] >= q[1] - 1 && r[3] <= q[3] + 1));
  return { bg: hex(bg.map(v => v / 255)), rgb: bg, ink: ink ? hex(ink.c.map(v => v / 255)) : null, rects: inner, marks: keep };
}

const MARK = 0x2460; // ①, ② … stehen im Text für die ausgeschnittenen Nummern
const isMark = c => { const n = c.codePointAt(0) - MARK; return n >= 0 && n < 20 ? n : -1; };

function withMarks(l, v, t) { // falsch erkannte Zeichen durch die Nummer aus dem Bild ersetzen
  if (!v || !v.marks.length) return l;
  const ch = l.chars.filter(c => { const m = (c.x0 + c.x1) / 2 - t.ox; return !c.c.trim() || !v.marks.some(q => m > q[0] - 1 && m < q[2] + 1 || c.x0 - t.ox > q[0] - 1 && c.x0 - t.ox < q[2] && c.size > l.style.size * 1.4); });
  const ref = ch.find(c => c.c.trim()); if (!ref) return l;
  for (const q of v.marks) ch.push({ ...ref, c: '\ue000', mark: q, x0: q[0] + t.ox, x1: q[2] + t.ox, x: q[0] + t.ox, y0: ref.y0, y1: ref.y1 });
  ch.sort((a, b) => a.x0 - b.x0);
  return finishLine({ block: l.block, dir: l.dir, chars: ch });
}

/* ---------- Absätze für Bearbeiten und Übersetzen ---------- */
const BULLET = /^[•◦▪■□●○‣➢➤✓✔\uf000-\uf0ff·–—-]$/;

function splitGaps(l) { // Tabellenzellen in einer Zeile trennen
  const parts = []; let cur = [];
  for (const c of l.chars) {
    const p = cur.length && [...cur].reverse().find(k => k.c.trim());
    if (p && c.c.trim() && c.x0 - p.x1 > 1.6 * Math.max(c.size, 4)) { parts.push(cur); cur = []; }
    cur.push(c);
  }
  parts.push(cur);
  return parts.map(p => { while (p.length && !p[p.length - 1].c.trim()) p.pop(); while (p.length && !p[0].c.trim()) p.shift(); return p; })
    .filter(p => p.length).map(chars => finishLine({ block: l.block, dir: l.dir, chars }));
}

function segments(i) {
  const t = pageText(i), segs = [], V = analyse(i), dots = t.lines.filter(l => l.text.length === 1 && BULLET.test(l.text));
  for (const raw of t.lines) {
    if (Math.abs(raw.dir[1]) > 0.01 || raw.dir[0] < 0) continue;
    const v = V.on.get(raw);
    for (let l of splitGaps(withMarks(raw, v, t))) {
      l.v = v;
      let bullet = false;
      if (l.chars.length > 2 && BULLET.test(l.chars[0].c) && !l.chars[1].c.trim()) {
        const k = l.chars.findIndex((c, n) => n > 0 && c.c.trim());
        l = finishLine({ block: l.block, dir: l.dir, chars: l.chars.slice(k) }); l.v = v; bullet = true;
      } else if (l.chars.length === 1 && BULLET.test(l.chars[0].c)) continue;
      // Der Aufzählungspunkt steht oft als eigene Zeile davor
      const s = segs[segs.length - 1], p = s && s.lines[s.lines.length - 1];
      const dy = p ? l.base - p.base : 0, sz = l.style.size;
      const joins = p && !bullet && !dots.some(d => Math.abs(d.base - l.base) < 0.35 * sz && d.x1 <= l.x0 + 1 && l.x0 - d.x1 < 4 * sz)
        && (p.block === l.block || v && p.v && Math.abs(p.x0 - l.x0) < 0.6 * sz && dy < 1.55 * sz && p.x1 > l.x1 - sz) && dy > 0.5 * sz && dy < 1.9 * sz
        && Math.abs(p.style.size - sz) < 0.12 * sz && p.style.bold === l.style.bold
        && Math.min(s.x1, l.x1) - Math.max(s.x0, l.x0) > 0
        && !(v && s.lines.length === 1 && /[.:!?]$/.test(p.text) && /^[A-ZÄÖÜ]/.test(l.text))
        && !/^(\d+[.)]|[a-z]\)|\(\w\)|[A-Z]\.)\s/.test(l.text)
        && !(/[.:!?]$/.test(p.text) && s.lines.length > 1 && p.x1 < s.x1 - 0.25 * (s.x1 - s.x0));
      if (joins) { s.lines.push(l); s.x0 = Math.min(s.x0, l.x0); s.x1 = Math.max(s.x1, l.x1); s.y0 = Math.min(s.y0, l.y0); s.y1 = Math.max(s.y1, l.y1); }
      else segs.push({ lines: [l], x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 });
    }
  }
  return segs.map((s, id) => {
    let text = '';
    for (const l of s.lines) {
      const x = l.text.replace(/\s+/g, ' ').replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl').replace(/ﬀ/g, 'ff').replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl').replace(/\u00ad$/, '-');
      if (text.endsWith('-') && /[a-zäöü]-$/.test(text) && /^[a-zäöü]/.test(x)) text = text.slice(0, -1) + x;
      else text += (text ? ' ' : '') + x;
    }
    const marks = s.lines.flatMap(l => l.chars.filter(c => c.mark).map(c => ({ box: c.mark, up: l.base - t.oy - c.mark[3] })));
    let mk = 0; text = text.replace(/\s*\ue000\s*/g, () => ` ${String.fromCodePoint(MARK + Math.min(mk++, 19))} `).replace(/ ([.,;:)])/g, '$1').trim();
    const n = s.lines.length, st = styleOf(s.lines.flatMap(l => l.chars));
    const lead = n > 1 ? (s.lines[n - 1].base - s.lines[0].base) / (n - 1) : st.size * 1.2;
    let align = 'left';
    if (n > 1) {
      const spread = f => { const v = s.lines.map(f); return Math.max(...v) - Math.min(...v); };
      const l = spread(l => l.x0), r = spread(l => l.x1), c = spread(l => (l.x0 + l.x1) / 2);
      if (l > 3 && c < 2) align = 'center'; else if (l > 3 && r < 2) align = 'right';
    } else if (Math.abs((s.x0 + s.x1) / 2 - t.ox - t.w / 2) < 3 && s.x0 - t.ox > t.w * 0.15) align = 'center';
    const vis = s.lines.filter(l => l.v), cover = [];
    if (vis.length) {
      if (vis[0].v.ink) st.color = vis[0].v.ink;
      for (const l of vis) for (const q of [...l.v.rects, ...l.v.marks]) if ((q[0] + q[2]) / 2 > l.x0 - t.ox - st.size * 0.3 && (q[0] + q[2]) / 2 < l.x1 - t.ox + st.size * 0.35) cover.push([q, l.v.bg]);
    }
    return { cover, marks, bg: vis.length ? vis[0].v.rgb : null, id, text, x0: s.x0 - t.ox, x1: s.x1 - t.ox, y0: s.y0 - t.oy, y1: s.y1 - t.oy, base: s.lines[0].base - t.oy, lead, align, n, style: st,
      rects: s.lines.map(l => [l.x0 - t.ox, l.base - t.oy, l.x1 - t.ox, l.style.size]) };
  });
}

/* ---------- Text setzen ---------- */
function fontName(s) {
  if (s.mono) return ['Courier', 'Courier-Oblique', 'Courier-Bold', 'Courier-BoldOblique'][(s.bold ? 2 : 0) + (s.italic ? 1 : 0)];
  if (s.serif) return ['Times-Roman', 'Times-Italic', 'Times-Bold', 'Times-BoldItalic'][(s.bold ? 2 : 0) + (s.italic ? 1 : 0)];
  return ['Helvetica', 'Helvetica-Oblique', 'Helvetica-Bold', 'Helvetica-BoldOblique'][(s.bold ? 2 : 0) + (s.italic ? 1 : 0)];
}
function getFont(name) {
  if (!fontCache.has(name)) fontCache.set(name, { font: new mupdf.Font(name), adv: new Map() });
  return fontCache.get(name);
}
const SUBST = { '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\u2011': '-', '\u2010': '-', '\u00ad': '', '\u2212': '–', '\t': ' ', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ẞ': 'SS' };
function glyphs(f, str) {
  const out = [];
  if (f.marks) return [...str].flatMap(c => { const n = isMark(c); return f.marks[n] ? [{ mark: n, w: f.marks[n].w }] : glyphs(f.plain, c); });
  for (const c0 of str) for (const c of (SUBST[c0] ?? c0)) {
    let g = f.adv.get(c);
    if (!g) {
      let id = f.font.encodeCharacter(c.codePointAt(0));
      if (!id && c !== ' ') id = f.font.encodeCharacter(63);
      g = { id, w: f.font.advanceGlyph(id) }; f.adv.set(c, g);
    }
    out.push(g);
  }
  return out;
}
const width = (f, s) => glyphs(f, s).reduce((a, g) => a + g.w, 0);

function wrap(f, text, size, max) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (let word of para.split(/ +/)) {
      const t = line ? line + ' ' + word : word;
      if (width(f, t) * size <= max + 0.01) { line = t; continue; }
      if (line) out.push(line);
      while (width(f, word) * size > max && word.length > 4) { // überlange Wörter hart trennen
        let k = word.length - 1;
        while (k > 2 && width(f, word.slice(0, k) + '-') * size > max) k--;
        out.push(word.slice(0, k) + '-'); word = word.slice(k);
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

const num = v => (Math.abs(v) < 1e-5 ? 0 : v).toFixed(4).replace(/\.?0+$/, '');

function layout(item) { // verkleinert, bis der Text in die Box passt
  const plain = getFont(fontName(item.style)), size0 = item.style.size;
  const f = item.marks?.length ? { ...plain, plain, marks: item.marks.map(m => ({ w: (m.box[2] - m.box[0]) / item.size0 })) } : plain;
  let best;
  for (let k = 1; k >= 0.5; k -= 0.03) {
    const size = size0 * k, lines = wrap(f, item.text, size, item.maxW), lead = Math.max(item.lead * k, size * 1.05);
    best = { f, size, lines, lead };
    const bottom = item.base + (lines.length - 1) * lead + size * 0.25;
    if (bottom <= item.maxY + 0.5) break;
  }
  return best;
}

function writeText(page, items, cover = [], i = 0) {
  const t = page.getBounds(), inv = mupdf.Matrix.invert(page.getTransform());
  const obj = page.getObject();
  let res = obj.getInheritable('Resources');
  if (!res || res.isNull()) res = obj.put('Resources', {});
  // Ressourcen können mit anderen Seiten geteilt sein: eigene Kopie anlegen
  const copy = doc.newDictionary();
  res.forEach((v, k) => { copy.put(k, v); });
  const fonts = doc.newDictionary(), old = res.get('Font');
  if (old && old.isDictionary()) old.forEach((v, k) => { fonts.put(k, v); });
  copy.put('Font', fonts); obj.put('Resources', copy);
  const names = new Map();
  let s = 'q\n';
  // Vor dem Abdecken ausgeschnittene Nummern als kleine Bilder einbetten
  const xo = doc.newDictionary(), oldX = res.get('XObject');
  if (oldX && oldX.isDictionary()) oldX.forEach((v, k) => { xo.put(k, v); });
  let nx = 0;
  for (const it of items) for (const m of it.marks || []) {
    const c = pixels(i, Math.min(12, Math.max(scan?.k || 2, 90 / (m.box[3] - m.box[1]))), true, m.box);
    let key; do key = 'PRdN' + nx++; while (xo.get(key) && !xo.get(key).isNull());
    xo.put(key, doc.addImage(new mupdf.Image(c.pix))); m.key = key; c.pix.destroy();
  }
  if (nx) copy.put('XObject', xo);
  const at = (a, b, c, d, x, y) => mupdf.Matrix.concat([a, b, c, d, x + t[0], y + t[1]], inv).map(num).join(' ');
  for (const [q, col] of cover) s += `q ${unhex(col).map(num).join(' ')} rg ${at(1, 0, 0, 1, q[0], q[1])} cm 0 0 ${num(q[2] - q[0])} ${num(q[3] - q[1])} re f Q\n`;
  for (const it of items) {
    const name = fontName(it.style);
    if (!names.has(name)) {
      const key = 'PRd' + name.replace(/-/g, '');
      const have = fonts.get(key);
      if (!have || have.isNull()) fonts.put(key, doc.addFont(getFont(name).font));
      names.set(name, key);
    }
    const L = layout(it), rgb = unhex(it.style.color).map(num).join(' ');
    L.lines.forEach((ln, n) => {
      if (!ln) return;
      const w = width(L.f, ln) * L.size;
      const x = it.x + (it.align === 'center' ? (it.maxW - w) / 2 : it.align === 'right' ? it.maxW - w : 0);
      let px = x, run = [];
      const y = it.base + n * L.lead, flush = () => { if (run.length) s += `BT ${rgb} rg /${names.get(name)} ${num(L.size)} Tf ${at(1, 0, 0, -1, px, y)} Tm <${run.map(g => g.id.toString(16).padStart(4, '0')).join('')}> Tj ET\n`; px += run.reduce((a, g) => a + g.w, 0) * L.size; run = []; };
      for (const g of glyphs(L.f, ln)) {
        if (g.mark === undefined) { run.push(g); continue; }
        flush(); const m = it.marks[g.mark], z = L.size / it.size0, w = (m.box[2] - m.box[0]) * z, h = (m.box[3] - m.box[1]) * z;
        s += `q ${at(w, 0, 0, -h, px, y - m.up * z)} cm /${m.key} Do Q\n`; px += w;
      }
      flush();
    });
  }
  s += 'Q\n';
  const list = doc.newArray(), c = obj.get('Contents');
  list.push(doc.addStream('q\n', {}));
  if (c && c.isArray()) c.forEach(v => { list.push(v); }); else if (c && !c.isNull()) list.push(c);
  list.push(doc.addStream('\nQ\n' + s, {}));
  obj.put('Contents', list);
}

function redact(page, rects) { // schmaler Streifen durch die x-Höhe: trifft nur diese Zeile
  const b = page.getBounds();
  for (const [x0, base, x1, size] of rects) {
    const a = page.createAnnotation('Redact');
    a.setRect([x0 + b[0] + size * 0.02, base + b[1] - size * 0.3, x1 + b[0] - size * 0.02, base + b[1] - size * 0.12]);
  }
  page.applyRedactions(false, 0, 0, 0);
}

// Freier Platz rechts und unten neben dem Absatz
function space(i, s, segs) {
  const t = pageText(i);
  const edges = t.edges.map(e => [e[0] - t.ox, e[1] - t.oy, e[2] - t.ox, e[3] - t.oy]);
  const margin = Math.max(...segs.map(q => q.x1));
  let right = s.n > 1 ? s.x1 : Math.max(s.x1, Math.min(margin, t.w - 10)), bottom = t.h - 12;
  const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > 1;
  for (const q of segs) if (q.id !== s.id && ov(s.y0, s.y1, q.y0, q.y1) && q.x0 > s.x0 + 1 && q.x0 >= s.x1 - 2) right = Math.min(right, q.x0 - 4);
  for (const e of edges) if (ov(s.y0, s.y1, e[1], e[3] + 1)) for (const x of [e[0], e[2]]) if (x >= s.x1 - 1) right = Math.min(right, Math.max(s.x1, x - 3));
  for (const q of segs) if (q.id !== s.id && q.y0 >= s.y1 - s.style.size * 0.4 && ov(s.x0, right, q.x0, q.x1)) bottom = Math.min(bottom, q.y0 - 1);
  for (const e of edges) if (ov(s.x0, right, e[0], e[2])) for (const y of [e[1], e[3]]) if (y >= s.y1 - s.style.size * 0.25) bottom = Math.min(bottom, y - 1);
  bottom = Math.max(bottom, s.y1);
  if (s.bg && scan?.A) { // Rahmen, Balken und Zeichnungen im Seitenbild als Grenze
    const { A, k } = scan, ink = (x, y) => dist(A.px, y * A.stride + x * 3, s.bg) > 32, X = v => Math.min(A.w - 1, Math.max(0, Math.round(v * k))), Y = v => Math.min(A.h - 1, Math.max(0, Math.round(v * k)));
    const e = s.style.size, own = (x, y) => s.cover.some(([q]) => x >= q[0] * k - 1 && x <= q[2] * k + 1 && y >= q[1] * k - 1 && y <= q[3] * k + 1), low = s.base + (s.n - 1) * s.lead;
    out: for (let x = X(s.x1 + e * 0.35); x <= X(right + 3); x++) for (let y = Y(s.y0 + e * 0.1); y <= Y(s.y1 - e * 0.1); y++) if (ink(x, y)) { right = Math.max(s.x1, Math.min(right, x / k - 3)); break out; }
    out2: for (let y = Y(low + e * 0.2); y <= Y(bottom); y++) for (let x = X(s.x0); x <= X(right); x++) if (ink(x, y) && !own(x, y)) { bottom = Math.max(low + e * 0.25, y / k - 1); break out2; }
  }
  // Nicht beliebig in Leerraum wachsen
  bottom = Math.min(bottom, s.y1 + Math.max(2, Math.ceil(s.n * 0.6)) * s.lead);
  return { right, bottom };
}

// changes: [{id, text, style?}] bezogen auf segments(i)
function replaceText(i, changes, name = 'Text ändern') {
  const segs = segments(i), items = [], rects = [], cover = [];
  for (const c of changes) {
    const s = segs[c.id];
    if (!s) continue;
    rects.push(...s.rects); cover.push(...s.cover);
    if (!c.text.trim()) continue;
    const sp = space(i, s, segs);
    let x = s.x0, maxW = Math.max(sp.right - s.x0, s.x1 - s.x0) + 0.5;
    if (s.align === 'center' && s.n === 1) { const c0 = (s.x0 + s.x1) / 2, h = Math.max((s.x1 - s.x0) / 2, sp.right - c0); x = c0 - h; maxW = 2 * h; }
    items.push({ text: c.text, x, base: s.base, maxW, maxY: sp.bottom, lead: s.lead, align: s.align, marks: s.marks, size0: s.style.size, style: { ...s.style, ...c.style } });
  }
  step(name, () => {
    const page = doc.loadPage(i);
    redact(page, rects);
    if (items.length || cover.length) writeText(page, items, cover, i);
    page.update(); page.destroy();
  });
  touch(i);
  return state();
}

function addText(i, { x, y, w, text, style }) {
  step('Text einfügen', () => {
    const page = doc.loadPage(i);
    writeText(page, [{ text, x, base: y + style.size * 0.8, maxW: w, maxY: 1e6, lead: style.size * 1.2, align: 'left', style }]);
    page.update(); page.destroy();
  });
  touch(i);
  return state();
}

/* ---------- Anmerkungen ---------- */
const EDIT = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Ink', 'Text', 'FreeText', 'Square', 'Circle', 'Line', 'Stamp']);
const listAnnots = page => page.getAnnotations().filter(a => EDIT.has(a.getType()));

function annots(i) {
  const page = need().loadPage(i), b = page.getBounds();
  const r = listAnnots(page).map((a, id) => {
    const q = a.getBounds();
    return { id, type: a.getType(), x0: q[0] - b[0], y0: q[1] - b[1], x1: q[2] - b[0], y1: q[3] - b[1], text: a.getContents(), color: hex(a.getColor()) };
  });
  page.destroy();
  return r;
}

function addAnnot(i, o) {
  step('Anmerkung', () => {
    const page = doc.loadPage(i), b = page.getBounds(), dx = b[0], dy = b[1];
    const a = page.createAnnotation(o.type);
    if (o.color) a.setColor(unhex(o.color));
    if (o.type === 'Ink') { a.setBorderWidth(o.width || 1.5); a.setInkList(o.strokes.map(s => s.map(p => [p[0] + dx, p[1] + dy]))); if (o.opacity) a.setOpacity(o.opacity); }
    else if (o.type === 'Text') { a.setRect([o.x + dx, o.y + dy, o.x + dx + 20, o.y + dy + 20]); a.setContents(o.text); }
    else a.setQuadPoints(o.rects.map(([x0, y0, x1, y1]) => [x0 + dx, y0 + dy, x1 + dx, y0 + dy, x0 + dx, y1 + dy, x1 + dx, y1 + dy]));
    if (o.subject) a.setSubject(o.subject);
    a.setModificationDate(new Date());
    a.update(); page.update(); page.destroy();
  });
  return state();
}

function editAnnot(i, id, o) {
  step(o.del ? 'Anmerkung löschen' : 'Anmerkung ändern', () => {
    const page = doc.loadPage(i), a = listAnnots(page)[id];
    if (!a) return;
    if (o.del) page.deleteAnnotation(a);
    else {
      if (o.text !== undefined) a.setContents(o.text);
      if (o.color) a.setColor(unhex(o.color));
      if (o.move) {
        const [dx, dy] = o.move;
        if (a.getType() === 'Ink' && o.scale) { const t = a.getInkList(), x = Math.min(...t.flat().map(p => p[0])), y = Math.min(...t.flat().map(p => p[1])); a.setInkList(t.map(s => s.map(p => [x + (p[0] - x) * o.scale, y + (p[1] - y) * o.scale]))); a.setBorderWidth(Math.max(0.4, a.getBorderWidth() * o.scale)); }
        else if (a.getType() === 'Ink') a.setInkList(a.getInkList().map(s => s.map(p => [p[0] + dx, p[1] + dy])));
        else if (a.hasRect()) { const r = a.getRect(); a.setRect([r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]); }
      }
      a.update();
    }
    page.update(); page.destroy();
  });
  return state();
}

/* ---------- Formulare ---------- */
function widgets(i) {
  const page = need().loadPage(i), b = page.getBounds();
  const r = page.getWidgets().map((w, id) => {
    const q = w.getBounds(), kind = w.isText() ? 'text' : w.isCheckbox() ? 'check' : w.isRadioButton() ? 'radio' : w.isChoice() ? 'choice' : 'other';
    return { id, kind, x0: q[0] - b[0], y0: q[1] - b[1], x1: q[2] - b[0], y1: q[3] - b[1], value: kind === 'other' ? '' : w.getValue(), ro: w.isReadOnly(),
      multi: kind === 'text' && w.isMultiline(), max: kind === 'text' ? w.getMaxLen() : 0, options: kind === 'choice' ? w.getOptions() : null, label: w.getLabel() || w.getName() };
  }).filter(w => w.kind !== 'other' && !w.ro);
  page.destroy();
  return r;
}
function setWidget(i, id, value) {
  step('Formularfeld', () => {
    const page = doc.loadPage(i), w = page.getWidgets()[id];
    if (w.isText()) w.setTextValue(value); else if (w.isChoice()) w.setChoiceValue(value); else w.toggle();
    w.update(); page.update(); page.destroy();
  });
  touch(i);
  return state();
}

/* ---------- Seiten ---------- */
function rotate(list, by) {
  step('Seiten drehen', () => { for (const i of list) { const o = doc.findPage(i), r = o.getInheritable('Rotate'); o.put('Rotate', (((r && r.isNumber() ? r.asNumber() : 0) + by) % 360 + 360) % 360); } });
  touch(); return info();
}
function remove(list) {
  if (list.length >= need().countPages()) throw new Error('Mindestens eine Seite muss bleiben');
  step('Seiten löschen', () => { for (const i of [...list].sort((a, b) => b - a)) doc.deletePage(i); });
  touch(); return info();
}
function reorder(order) {
  step('Seiten sortieren', () => {
    const objs = order.map(i => doc.findPage(i)), n = order.length;
    // Vererbte Werte vor dem Umhängen auf die Seite schreiben
    for (const o of objs) for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) { const v = o.getInheritable(k); if (v && !v.isNull()) o.put(k, v); }
    for (let k = n - 1; k >= 0; k--) doc.deletePage(k);
    objs.forEach(o => doc.insertPage(-1, o));
  });
  touch(); return info();
}
function insertPdf(at, bytes, password) {
  const d = mupdf.Document.openDocument(bytes, 'application/pdf');
  if (d.needsPassword() && !d.authenticatePassword(password || '')) return { needsPassword: true, wrong: !!password };
  const src = d.asPDF(), n = src.countPages();
  step('PDF einfügen', () => { const g = doc.newGraftMap(); for (let k = 0; k < n; k++) g.graftPage(at + k, src, k); });
  src.destroy(); touch();
  return { ...info(), inserted: n };
}
function extract(list) {
  const out = new mupdf.PDFDocument(), g = out.newGraftMap();
  list.forEach(i => g.graftPage(-1, need(), i));
  const buf = out.saveToBuffer('garbage=3,compress=yes').asUint8Array().slice();
  out.destroy(); return buf;
}

/* ---------- Suche, Links, Speichern ---------- */
function search(needle) {
  const hits = [];
  for (let i = 0, n = need().countPages(); i < n && hits.length < 2000; i++) {
    const page = doc.loadPage(i), b = page.getBounds();
    for (const h of page.search(needle, 'ignore-case,ignore-diacritics')) hits.push({ page: i, rects: h.map(q => [Math.min(q[0], q[4]) - b[0], Math.min(q[1], q[3]) - b[1], Math.max(q[2], q[6]) - b[0], Math.max(q[5], q[7]) - b[1]]) });
    page.destroy();
  }
  return hits;
}
function links(i) {
  const page = need().loadPage(i), b = page.getBounds();
  const r = page.getLinks().map(l => { const q = l.getBounds(), ext = l.isExternal(), uri = l.getURI(); let to = -1; if (!ext) try { to = doc.resolveLink(l); } catch {}
    return { x0: q[0] - b[0], y0: q[1] - b[1], x1: q[2] - b[0], y1: q[3] - b[1], uri: ext ? uri : '', to }; });
  page.destroy(); return r;
}
function save() { // Kopie aufräumen, damit das offene Dokument samt Rückgängig unberührt bleibt
  const raw = need().saveToBuffer('').asUint8Array().slice();
  stale = true; point = { pos, bytes: raw }; // Speichern verschmilzt das Journal von MuPDF, siehe restore()
  const c = mupdf.Document.openDocument(raw, 'application/pdf').asPDF();
  if (c.needsPassword()) return raw;
  const out = c.saveToBuffer('garbage=3,compress=yes').asUint8Array().slice();
  c.destroy();
  return out;
}
function restore(to) { // vom nächstgelegenen gesicherten Stand aus neu aufbauen
  const keep = { base, pass, log, point }, from = point && point.pos <= to ? point : { pos: 0, bytes: base };
  open(from.bytes, pass);
  ({ base, pass, log, point } = keep); root = from.pos;
  for (pos = from.pos; pos < to; pos++) raw[log[pos][0]](...log[pos][1]);
  touch();
}
function undo() {
  if (pos > 0) {
    let to = pos - 1; const g = log[to][2];
    while (g && to > 0 && log[to - 1][2] === g) to--;
    if (stale || to < root) restore(to); else while (pos > to) { need().undo(); pos--; }
    touch();
  }
  return info();
}
function redo() {
  if (pos < log.length) {
    const g = log[pos][2];
    do { if (!stale && need().canRedo()) doc.redo(); else raw[log[pos][0]](...log[pos][1]); pos++; touch(); } while (g && pos < log.length && log[pos][2] === g);
  }
  return info();
}

const raw = { replaceText, addText, addAnnot, editAnnot, setWidget, rotate, remove, reorder, insertPdf };
const logged = {};
for (const fn of Object.keys(raw)) logged[fn] = (...args) => {
  const before = need().getJournal().position;
  const r = raw[fn](...args);
  if (doc.getJournal().position > before) { if (point && point.pos > pos) point = null; log = log.slice(0, pos); log.push([fn, args, group]); pos++; }
  return { ...r, ...state() };
};

const setGroup = g => { group = g; };

export const api = { setGroup, ...logged, open, info, outline, render, textLayer, segments, annots, widgets, extract, search, links, save, undo, redo };
