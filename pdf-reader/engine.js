// PDF-Kern: kapselt MuPDF (WASM). Läuft im Worker und zum Testen in Node.
import * as mupdf from './lib/mupdf.js';

const RGB = mupdf.ColorSpace.DeviceRGB;
let doc = null;
let textCache = new Map();
// Original + Liste der Änderungen: Grundlage für Rückgängig nach dem Speichern
let base = null, pass, log = [], pos = 0, stale = false;
let group = 0; // zusammengehörige Schritte (z. B. Übersetzung über viele Seiten) gemeinsam rückgängig
const fontCache = new Map();

const need = () => { if (!doc) throw new Error('Kein PDF geöffnet'); return doc; };
const touch = p => { if (p === undefined) textCache.clear(); else textCache.delete(p); };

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
  base = bytes; pass = password; log = []; pos = 0; stale = false;
  textCache.clear();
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
  const lines = [], edges = [];
  let block = -1, L = null;
  st.walk({
    onImageBlock(r) { edges.push([r[0], r[1], r[2], r[3]]); },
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
  const out = { ox: b[0], oy: b[1], w: b[2] - b[0], h: b[3] - b[1], edges, lines: lines.map(finishLine) };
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
  const t = pageText(i), segs = [];
  for (const raw of t.lines) {
    if (Math.abs(raw.dir[1]) > 0.01 || raw.dir[0] < 0) continue;
    for (let l of splitGaps(raw)) {
      let bullet = false;
      if (l.chars.length > 2 && BULLET.test(l.chars[0].c) && !l.chars[1].c.trim()) {
        const k = l.chars.findIndex((c, n) => n > 0 && c.c.trim());
        l = finishLine({ block: l.block, dir: l.dir, chars: l.chars.slice(k) }); bullet = true;
      } else if (l.chars.length === 1 && BULLET.test(l.chars[0].c)) continue;
      // Der Aufzählungspunkt steht oft als eigene Zeile davor
      const s = segs[segs.length - 1], p = s && s.lines[s.lines.length - 1];
      const dy = p ? l.base - p.base : 0, sz = l.style.size;
      const joins = p && !bullet && p.block === l.block && dy > 0.5 * sz && dy < 1.9 * sz
        && Math.abs(p.style.size - sz) < 0.12 * sz && p.style.bold === l.style.bold
        && Math.min(s.x1, l.x1) - Math.max(s.x0, l.x0) > 0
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
    const n = s.lines.length, st = styleOf(s.lines.flatMap(l => l.chars));
    const lead = n > 1 ? (s.lines[n - 1].base - s.lines[0].base) / (n - 1) : st.size * 1.2;
    let align = 'left';
    if (n > 1) {
      const spread = f => { const v = s.lines.map(f); return Math.max(...v) - Math.min(...v); };
      const l = spread(l => l.x0), r = spread(l => l.x1), c = spread(l => (l.x0 + l.x1) / 2);
      if (l > 3 && c < 2) align = 'center'; else if (l > 3 && r < 2) align = 'right';
    } else if (Math.abs((s.x0 + s.x1) / 2 - t.ox - t.w / 2) < 3 && s.x0 - t.ox > t.w * 0.15) align = 'center';
    return { id, text, x0: s.x0 - t.ox, x1: s.x1 - t.ox, y0: s.y0 - t.oy, y1: s.y1 - t.oy, base: s.lines[0].base - t.oy, lead, align, n, style: st,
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
  const f = getFont(fontName(item.style)), size0 = item.style.size;
  let best;
  for (let k = 1; k >= 0.5; k -= 0.03) {
    const size = size0 * k, lines = wrap(f, item.text, size, item.maxW), lead = Math.max(item.lead * k, size * 1.05);
    best = { f, size, lines, lead };
    const bottom = item.base + (lines.length - 1) * lead + size * 0.25;
    if (bottom <= item.maxY + 0.5) break;
  }
  return best;
}

function writeText(page, items) {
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
      const m = mupdf.Matrix.concat([1, 0, 0, -1, x + t[0], it.base + n * L.lead + t[1]], inv);
      s += `BT ${rgb} rg /${names.get(name)} ${num(L.size)} Tf ${m.map(num).join(' ')} Tm <${glyphs(L.f, ln).map(g => g.id.toString(16).padStart(4, '0')).join('')}> Tj ET\n`;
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
  // Nicht beliebig in Leerraum wachsen
  bottom = Math.min(bottom, s.y1 + Math.max(2, Math.ceil(s.n * 0.6)) * s.lead);
  return { right, bottom };
}

// changes: [{id, text, style?}] bezogen auf segments(i)
function replaceText(i, changes, name = 'Text ändern') {
  const segs = segments(i), items = [], rects = [];
  for (const c of changes) {
    const s = segs[c.id];
    if (!s) continue;
    rects.push(...s.rects);
    if (!c.text.trim()) continue;
    const sp = space(i, s, segs);
    let x = s.x0, maxW = Math.max(sp.right - s.x0, s.x1 - s.x0) + 0.5;
    if (s.align === 'center' && s.n === 1) { const c0 = (s.x0 + s.x1) / 2, h = Math.max((s.x1 - s.x0) / 2, sp.right - c0); x = c0 - h; maxW = 2 * h; }
    items.push({ text: c.text, x, base: s.base, maxW, maxY: sp.bottom, lead: s.lead, align: s.align, style: { ...s.style, ...c.style } });
  }
  step(name, () => {
    const page = doc.loadPage(i);
    redact(page, rects);
    if (items.length) writeText(page, items);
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
  stale = true; // Speichern verschmilzt das Journal von MuPDF, siehe rebuild()
  const c = mupdf.Document.openDocument(raw, 'application/pdf').asPDF();
  if (c.needsPassword()) return raw;
  const out = c.saveToBuffer('garbage=3,compress=yes').asUint8Array().slice();
  c.destroy();
  return out;
}
function rebuild() {
  const l = log, at = pos;
  open(base, pass);
  for (const e of l) { raw[e[0]](...e[1]); log.push(e); }
  for (pos = l.length; pos > at; pos--) doc.undo();
  textCache.clear();
}
function undo() { if (pos > 0) { if (stale) rebuild(); const g = log[pos - 1][2]; do { need().undo(); pos--; } while (g && pos > 0 && log[pos - 1][2] === g); touch(); } return info(); }
function redo() { if (pos < log.length) { if (stale) rebuild(); const g = log[pos][2]; do { need().redo(); pos++; } while (g && pos < log.length && log[pos][2] === g); touch(); } return info(); }

const raw = { replaceText, addText, addAnnot, editAnnot, setWidget, rotate, remove, reorder, insertPdf };
const logged = {};
for (const fn of Object.keys(raw)) logged[fn] = (...args) => {
  const before = need().getJournal().position;
  const r = raw[fn](...args);
  if (doc.getJournal().position > before) { log = log.slice(0, pos); log.push([fn, args, group]); pos++; }
  return { ...r, ...state() };
};

const setGroup = g => { group = g; };

export const api = { setGroup, ...logged, open, info, outline, render, textLayer, segments, annots, widgets, extract, search, links, save, undo, redo };
