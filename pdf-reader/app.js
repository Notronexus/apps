const $ = id => document.getElementById(id);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const ICON = {
  side: 'M4 5h16v14H4zM9 5v14', open: 'M3 19V6h6l2 2h8v3M3 19l3-8h16l-3 8z', save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', redo: 'm16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14', find: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M15.5 15.5 20 20', more: 'M12 5v.01M12 12v.01M12 19v.01', cursor: 'M8 4h8M8 20h8M12 4v16', mark: 'm5 15 9-9 4 4-9 9H5zM3 21h18',
  note: 'M4 4h16v12h-7l-4 4v-4H4zM8 8h8M8 12h5', pen: 'M4 20l1-4L16 5l3 3L8 19z', edit: 'M4 7V4h10v3M9 4v14M7 18h4M20 10l-6 6-1 3 3-1 6-6z', text: 'M5 8V5h14v3M12 5v14M9 19h6', sign: 'M3 17c4-1 6-12 8-12s-3 11-1 11 2-4 4-4 0 4 2 4 2-1 4-1M3 21h18',
  pages: 'M8 3h12v14H8zM4 7v14h12', lang: 'M3 6h10M8 4v2M11 6c-1 5-4 8-8 9M5 9c1 3 4 5 7 6M12 20l4.5-11L21 20M13.7 16h5.6', up: 'm6 15 6-6 6 6', down: 'm6 9 6 6 6-6', x: 'M6 6l12 12M18 6 6 18', rotl: 'M4 5v5h5M4.5 10A8 8 0 1 1 5 16', rotr: 'M20 5v5h-5M19.5 10A8 8 0 1 0 19 16', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', out: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7',
};
for (const b of document.querySelectorAll('[data-i]')) {
  b.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[b.dataset.i]}"/></svg>`);
  if (!b.textContent.trim()) b.setAttribute('aria-label', b.title);
}

/* ---------- Worker ---------- */
const worker = new Worker('./worker.js', { type: 'module' });
let callId = 0; const waiting = new Map();
worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); data.e !== undefined ? w[1](new Error(data.e)) : w[0](data.r); };
worker.onerror = e => toast('Die PDF-Engine konnte nicht geladen werden: ' + (e.message || 'Netzwerkfehler'), true);
const pdf = new Proxy({}, { get: (_, fn) => (...args) => new Promise((a, b) => { waiting.set(++callId, [a, b]); worker.postMessage({ id: callId, fn, args }); }) });

let toastT;
function toast(msg, err) { const t = $('toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 9000 : 4500); }
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e?.name !== 'AbortError') { console.error(e); toast(e.message || String(e), true); } } };

/* ---------- Zustand ---------- */
const S = { pages: [], scale: 1, fit: true, mode: 'select', name: '', handle: null, dirty: false, translated: false, cur: 0, color: '#ffd84d', pen: '#d3202a', penW: 2, hits: [], hit: -1, sig: null };
const view = $('view'), pagesEl = $('pages');
const mobile = matchMedia('(pointer:coarse)').matches;

function dialog(html, setup) {
  const d = $('dlg'); d.innerHTML = html;
  return new Promise(res => {
    let done = false; const end = v => { if (!done) { done = true; d.close(); res(v); } };
    d.oncancel = () => end(null); d.onclose = () => end(null);
    d.querySelectorAll('[data-x]').forEach(b => { b.onclick = () => end(null); });
    d.showModal(); setup(d, end);
  });
}
const askPassword = wrong => dialog(`<h2>Passwort nötig</h2><p>${wrong ? 'Das Passwort stimmt nicht.' : 'Dieses PDF ist verschlüsselt.'}</p><form><label><input type="password" aria-label="PDF-Passwort" autocomplete="off"></label><div class="row"><button type="button" data-x>Abbrechen</button><button class="pri">Öffnen</button></div></form>`,
  (d, end) => { d.querySelector('form').onsubmit = e => { e.preventDefault(); end(d.querySelector('input').value); }; });

/* ---------- Öffnen ---------- */
const canPick = 'showOpenFilePicker' in window;
const TYPES = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];
async function pickFile() {
  if (canPick) { const [h] = await showOpenFilePicker({ types: TYPES }); return { file: await h.getFile(), handle: h }; }
  return new Promise(res => { const f = $('file'); f.value = ''; f.onchange = () => res(f.files[0] ? { file: f.files[0] } : null); f.click(); });
}
const mayDiscard = () => !S.dirty || confirm('Es gibt ungespeicherte Änderungen. Trotzdem ein anderes PDF öffnen?');
async function loadFile(file, handle) {
  if (!mayDiscard()) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let r = await pdf.open(bytes);
  while (r.needsPassword) { const pw = await askPassword(r.wrong); if (pw === null) return; r = await pdf.open(bytes, pw); }
  Object.assign(S, { name: file.name || 'Dokument.pdf', handle: handle || null, dirty: false, translated: false, hits: [], hit: -1, cur: 0, fit: true });
  pagesEl.replaceChildren(); S.pages = []; closeEditor(); sel.clear();
  document.body.classList.remove('leer'); $('bSave').disabled = false;
  apply(r); buildOutline(r.outline); setMode('select'); view.scrollTo(0, 0); closeFind(); view.focus();
}
const openPick = guard(async () => { const f = await pickFile(); if (f) await loadFile(f.file, f.handle); });

// Neuen Dokumentstand übernehmen (nach Öffnen, Rückgängig, Seitenaktionen)
function apply(r) {
  if (r.pages) {
    while (S.pages.length > r.pages.length) { S.pages.pop().el.remove(); }
    r.pages.forEach((p, i) => {
      let P = S.pages[i];
      if (!P) {
        const cv = el('canvas'), lay = el('div', { className: 'lay' }), e = el('div', { className: 'page' }, cv, lay);
        P = { el: e, cv, lay, i }; e.dataset.i = i; S.pages.push(P); pagesEl.append(e);
      }
      P.w = p.w; P.h = p.h; P.dirty = true; P.loaded = false;
    });
    relayout(); buildThumbs();
  }
  buttons(r);
}
function buttons(r) { $('bUndo').disabled = !r.canUndo; $('bRedo').disabled = !r.canRedo; title(); }
function title() { $('name').textContent = (S.dirty ? '● ' : '') + S.name; $('name').title = S.name; document.title = S.name ? S.name + ' – PDF-Reader' : 'PDF-Reader'; $('pageCount').textContent = '/ ' + S.pages.length; }
function changed(r, i) { S.dirty = true; if (r.pages) apply(r); else { refresh(i); buttons(r); } }
function refresh(i) { const P = S.pages[i]; P.dirty = true; P.loaded = false; P.thumb = false; pump(); thumbPump(); }

/* ---------- Anzeige ---------- */
function relayout() {
  if (!S.pages.length) return;
  if (S.fit) { const m = Math.max(...S.pages.map(p => p.w)); S.scale = clamp((view.clientWidth - (innerWidth < 820 ? 16 : 28)) / m, 0.2, mobile ? 4 : 1.6); }
  for (const P of S.pages) { P.el.style.width = P.w * S.scale + 'px'; P.el.style.height = P.h * S.scale + 'px'; P.lay.style.cssText = `width:${P.w}px;height:${P.h}px;transform:scale(${S.scale})`; }
  $('bFit').textContent = Math.round(S.scale * 100) + ' %';
  onScroll();
}
function zoomTo(s, cx, cy) {
  const r = view.getBoundingClientRect(); cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 3;
  const P = S.pages.find(p => p.el.getBoundingClientRect().bottom >= cy) || S.pages[S.cur]; if (!P) return;
  const b = P.el.getBoundingClientRect(), x = (cx - b.left) / S.scale, y = (cy - b.top) / S.scale;
  S.fit = false; S.scale = clamp(s, 0.2, 6); relayout();
  const n = P.el.getBoundingClientRect(); view.scrollBy(n.left + x * S.scale - cx, n.top + y * S.scale - cy);
}
const near = m => { const v = view.getBoundingClientRect(); return S.pages.filter(P => { const b = P.el.getBoundingClientRect(); return b.bottom > v.top - m && b.top < v.bottom + m; }); };
let scrollT;
function onScroll() {
  if (!S.pages.length) return;
  const v = view.getBoundingClientRect(), mid = v.top + v.height * 0.4;
  const P = S.pages.find(p => p.el.getBoundingClientRect().bottom >= mid) || S.pages.at(-1);
  if (P.i !== S.cur || document.activeElement !== $('pageNo') && $('pageNo').value !== String(P.i + 1)) { S.cur = P.i; $('pageNo').value = P.i + 1; markCur(); }
  clearTimeout(scrollT); scrollT = setTimeout(pump, 60);
}
view.addEventListener('scroll', () => { onScroll(); hideSel(); });
new ResizeObserver(() => { if (S.fit) relayout(); else pump(); }).observe(view);

let pumping = false;
async function pump() {
  if (pumping) return; pumping = true;
  try {
    for (;;) {
      const v = view.clientHeight, list = near(v * 0.8);
      for (const P of S.pages) if (P.cv.width > 1 && !list.includes(P) && Math.abs(P.i - S.cur) > 6) { P.cv.width = P.cv.height = 1; P.drawn = 0; if (!P.lay.contains(document.activeElement)) { P.lay.replaceChildren(); P.loaded = false; } }
      const cap = mobile ? 9e6 : 2e7;
      const want = P => Math.min(S.scale * devicePixelRatio, Math.sqrt(cap / (P.w * P.h)));
      const P = list.sort((a, b) => Math.abs(a.i - S.cur) - Math.abs(b.i - S.cur)).find(P => P.dirty || !P.loaded || Math.abs((P.drawn || 0) - want(P)) > 0.01);
      if (!P) break;
      const s = want(P);
      if (P.dirty || Math.abs((P.drawn || 0) - s) > 0.01) {
        P.dirty = false;
        const r = await pdf.render(P.i, s);
        P.cv.width = r.w; P.cv.height = r.h; P.cv.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0); P.drawn = s;
      }
      if (!P.loaded) await loadLayers(P);
    }
  } catch (e) { console.error(e); toast('Seite konnte nicht dargestellt werden: ' + e.message, true); }
  pumping = false;
}

const mctx = el('canvas').getContext('2d'); mctx.font = '100px Arial, Helvetica, sans-serif';
const mw = t => mctx.measureText(t).width / 100;

async function loadLayers(P) {
  P.loaded = true; const i = P.i;
  const [t, w, a, l, sg] = await Promise.all([pdf.textLayer(i), pdf.widgets(i), pdf.annots(i), pdf.links(i), S.mode === 'edit' ? pdf.segments(i) : null]);
  if (P.lay.querySelector('.ed')) return;
  const tl = el('div', { className: 'tl' });
  P.lines = t.lines;
  t.lines.forEach((L, li) => {
    const fs = Math.max(1, L.h ? (L.y1 - L.y0) * 0.94 : L.s);
    L.spans = L.w.map(([txt, x, wd, y]) => {
      const s = el('span', { textContent: txt }), k = wd / (mw(txt) * fs || 1);
      s.style.cssText = `left:${x}px;top:${L.h ? L.y0 : y - fs}px;font-size:${fs}px;transform:${L.h ? '' : `translateY(${fs}px) rotate(${L.a}rad) translateY(${-fs}px) `}scaleX(${k})`;
      s.L = L; s.li = li; tl.append(s); return s;
    });
  });
  P.annots = a; P.links = l;
  P.lay.replaceChildren(tl, ...w.map(f => field(P, f)), ...a.filter(x => /Ink|Text|Square|Circle|Stamp/.test(x.type)).map(x => annotBox(P, x)));
  if (sg && S.mode === 'edit') P.lay.append(...sg.map(s => segBox(P, s)));
  drawHits(P); pageMode(P);
}
const box = (e, o) => { e.style.left = o.x0 + 'px'; e.style.top = o.y0 + 'px'; e.style.width = o.x1 - o.x0 + 'px'; e.style.height = o.y1 - o.y0 + 'px'; return e; };
const at = (P, e) => { const b = P.el.getBoundingClientRect(); return [(e.clientX - b.left) / S.scale, (e.clientY - b.top) / S.scale]; };
const pageOf = n => { const e = (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.('.page'); return e ? S.pages[+e.dataset.i] : null; };

/* ---------- Formularfelder ---------- */
function field(P, f) {
  const set = guard(async v => changed(await pdf.setWidget(P.i, f.id, v), P.i));
  let e;
  if (f.kind === 'text') {
    e = el(f.multi ? 'textarea' : 'input', { value: f.value }); if (f.max > 0) e.maxLength = f.max;
    e.style.fontSize = clamp(f.multi ? 11 : (f.y1 - f.y0) * 0.62, 6, 14) + 'px';
    e.onchange = () => set(e.value);
  } else if (f.kind === 'choice') {
    e = el('select', {}, ...f.options.map(o => el('option', { value: o, textContent: o }))); e.value = f.value; e.onchange = () => set(e.value);
  } else e = el('button', { type: 'button', onclick: () => set() });
  e.className = 'f'; e.title = f.label; e.setAttribute('aria-label', f.label || 'Formularfeld');
  return box(e, f);
}

/* ---------- Textauswahl und Strg+C ---------- */
function caret(P, x, y) { // nächstgelegene Textstelle, auch in Leerräumen
  let best, bd = Infinity;
  for (const L of P.lines || []) if (L.h && L.spans.length) {
    const x0 = L.w[0][1], z = L.w.at(-1), x1 = z[1] + z[2];
    const dy = y < L.y0 ? L.y0 - y : y > L.y1 ? y - L.y1 : 0, dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0, d = dy * 3 + dx + Math.abs(y - (L.y0 + L.y1) / 2) * 0.01;
    if (d < bd) { bd = d; best = L; }
  }
  if (!best) return null;
  let k = best.w.findIndex(w => x < w[1] + w[2]); if (k < 0) k = best.w.length - 1;
  const [t, wx, ww] = best.w[k], f = clamp((x - wx) / (ww || 1), 0, 1), full = mw(t) || 1;
  let n = 0; while (n < t.length && (mw(t.slice(0, n)) + mw(t.slice(0, n + 1))) / 2 / full < f) n++;
  return [best.spans[k].firstChild, n, best];
}
let drag = null;
view.addEventListener('mousedown', e => {
  hideSel(); const P = pageOf(e.target);
  if (!P || e.button || !(S.mode === 'select' || S.mode === 'mark') || e.target.closest('.f,.an,.ed')) return;
  const [x, y] = at(P, e), c = caret(P, x, y), g = getSelection();
  if (!c) return;
  if (e.detail === 3) { e.preventDefault(); g.setBaseAndExtent(c[2].spans[0].firstChild, 0, c[2].spans.at(-1).firstChild, c[2].spans.at(-1).textContent.length); return; }
  if (e.detail === 2 && e.target.matches('.tl span')) return;
  e.preventDefault(); view.focus({ preventScroll: true });
  if (e.shiftKey && g.anchorNode) { g.extend(c[0], c[1]); return; }
  g.removeAllRanges(); drag = { c, x: e.clientX, y: e.clientY };
});
addEventListener('mousemove', e => {
  if (!drag || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
  const v = view.getBoundingClientRect(); if (e.clientY > v.bottom - 24) view.scrollBy(0, 18); else if (e.clientY < v.top + 24) view.scrollBy(0, -18);
  const P = S.pages.find(p => p.el.getBoundingClientRect().bottom >= e.clientY) || S.pages.at(-1);
  const c = caret(P, ...at(P, e)); if (c) getSelection().setBaseAndExtent(drag.c[0], drag.c[1], c[0], c[1]);
});
addEventListener('mouseup', e => { drag = null; if (!e.target.closest?.('.pop')) setTimeout(selEnd, 0); });
let selT; document.addEventListener('selectionchange', () => { if (mobile) { clearTimeout(selT); selT = setTimeout(selEnd, 500); } });

function selected() { // [{P, L, span, a, b}] in Lesereihenfolge
  const g = getSelection(); if (!g.rangeCount || g.isCollapsed) return [];
  const r = g.getRangeAt(0), out = [];
  if (!view.contains(r.commonAncestorContainer)) return out;
  for (const P of S.pages) if (P.lines && r.intersectsNode(P.el)) for (const L of P.lines) for (const s of L.spans || []) {
    const n = s.firstChild; if (!n || !s.isConnected || !r.intersectsNode(n)) continue;
    const a = r.startContainer === n ? r.startOffset : 0, b = r.endContainer === n ? r.endOffset : n.length;
    if (b > a) out.push({ P, L, s, a, b });
  }
  return out;
}
function joinLines(list) { // list: [{t, L, P}] – Fließtext zusammenziehen, Absätze und Listen behalten
  let out = '', p = null;
  for (const c of list) {
    if (p) {
      const A = p.L, B = c.L, same = p.P === c.P, z = A.w.at(-1), aEnd = z[1] + z[2], bEnd = B.w.at(-1)[1] + B.w.at(-1)[2];
      const row = same && Math.abs(A.y0 - B.y0) < (A.y1 - A.y0) * 0.5;
      const flow = same && A.b === B.b && B.y0 > A.y0 && aEnd - A.w[0][1] > 0.72 * Math.max(aEnd - A.w[0][1], bEnd - B.w[0][1]) && !/^\s*([•▪◦–-]|\d+[.)])\s/.test(c.t);
      if (row) out = out.trimEnd() + (B.w[0][1] - aEnd > 12 && !/^[•▪◦–-]$/.test(p.t.trim()) ? '\t' : ' ');
      else if (flow) out = /[a-zäöüß]-$/.test(out.trimEnd()) && /^[a-zäöüß]/.test(c.t) ? out.trimEnd().slice(0, -1) : out.trimEnd() + ' ';
      else out = out.trimEnd() + '\n';
    }
    out += c.t; p = c;
  }
  return out.trim();
}
function selText() {
  const lines = []; for (const x of selected()) { const t = x.s.textContent.slice(x.a, x.b), l = lines.at(-1); if (l && l.L === x.L) l.t += t; else lines.push({ t, L: x.L, P: x.P }); }
  return joinLines(lines);
}
document.addEventListener('copy', e => {
  if (e.target.closest?.('input,textarea,dialog,#card')) return;
  const t = selText(); if (t) { e.clipboardData.setData('text/plain', t); e.preventDefault(); toast('Text kopiert'); }
});
const copy = async t => { await navigator.clipboard.writeText(t); toast('Text kopiert'); };

const hideSel = () => { $('sel').hidden = true; };
function place(p, r) { p.hidden = false; const b = p.getBoundingClientRect(); p.style.left = clamp(r.left + r.width / 2 - b.width / 2, 8, innerWidth - b.width - 8) + 'px'; p.style.top = clamp(r.bottom + 10 + b.height > innerHeight - 70 ? r.top - b.height - 10 : r.bottom + 10, 56, innerHeight - b.height - 8) + 'px'; }
const selRect = () => { const q = selected(); if (!q.length) return null; return q.at(-1).s.getBoundingClientRect(); };
function selEnd() {
  if (S.mode !== 'select' && S.mode !== 'mark') return;
  const r = selRect(); if (!r) return hideSel();
  if (S.mode === 'mark') { if (!mobile) markSel('Highlight'); else place($('sel'), r); } else place($('sel'), r);
}
const markSel = guard(async type => {
  const by = new Map();
  for (const x of selected()) {
    const [t, wx, ww] = x.L.w[x.L.spans.indexOf(x.s)]; if (!x.L.h) continue;
    const f = mw(t) || 1, x0 = wx + ww * mw(t.slice(0, x.a)) / f, x1 = wx + ww * mw(t.slice(0, x.b)) / f;
    if (!by.has(x.P)) by.set(x.P, new Map());
    const m = by.get(x.P), r = m.get(x.L); if (r) { r[0] = Math.min(r[0], x0); r[2] = Math.max(r[2], x1); } else m.set(x.L, [x0, x.L.y0, x1, x.L.y1]);
  }
  hideSel(); getSelection().removeAllRanges();
  for (const [P, m] of by) changed(await pdf.addAnnot(P.i, { type, color: type === 'Highlight' ? S.color : '#d3202a', rects: [...m.values()] }), P.i);
});
$('sCopy').onclick = guard(async () => { await copy(selText()); hideSel(); });
$('sHi').onclick = () => markSel('Highlight'); $('sUl').onclick = () => markSel('Underline'); $('sSt').onclick = () => markSel('StrikeOut');
$('sel').addEventListener('mousedown', e => e.preventDefault());

/* ---------- Übersetzer (Chrome/Edge) ---------- */
let translator = null; const memo = new Map();
const NO_TR = 'Dieser Browser hat keinen eingebauten Übersetzer. Öffne den PDF-Reader in einem aktuellen Chrome (PC oder Android) oder in Edge am PC.';
async function getTranslator(onLoad, signal) {
  if (translator) return translator;
  if (!('Translator' in self)) throw new Error(NO_TR);
  const o = { sourceLanguage: 'en', targetLanguage: 'de' }, a = await Translator.availability(o);
  if (a === 'unavailable') throw new Error('Der Browser meldet: Übersetzung Englisch → Deutsch ist auf diesem Gerät nicht verfügbar.');
  const make = Translator.create({ ...o, signal, monitor(m) { m.addEventListener('downloadprogress', e => onLoad?.(e.loaded)); } });
  make.catch(() => {});
  translator = await (signal ? Promise.race([make, new Promise((_, no) => signal.addEventListener('abort', () => no(new DOMException('Abgebrochen', 'AbortError'))))]) : make);
  return translator;
}
async function tr(text) {
  if (memo.has(text)) return memo.get(text);
  // Nummern aus dem Bild (①…) als (n) durch den Übersetzer schleusen
  const marks = [...text.matchAll(/[①-⑳]/g)].map(m => m[0]); let o = 1; while (marks.some((_, k) => text.includes(`(${o + k})`))) o += 10;
  let k = 0, r = (await translator.translate(text.replace(/[①-⑳]/g, () => `(${o + k++})`))).trim();
  marks.forEach((m, n) => { const t = r.replace(new RegExp(`\\(\\s*${o + n}\\s*\\)`), () => m); r = t === r ? r.replace(/([.!?]?)$/, ` ${m}$1`) : t; });
  memo.set(text, r); return r;
}
const worth = t => /\p{L}{3,}/u.test(t) && !/^(https?:\/\/|www\.|\S+@)\S+$/.test(t.trim());

$('sTr').onclick = async () => {
  const text = selText(), r = selRect(); if (!text) return; hideSel();
  const c = $('card'), p = el('p', { textContent: 'Übersetze …' }); c.replaceChildren(p); place(c, r);
  const x = el('button', { textContent: 'Schließen', onclick: () => { c.hidden = true; } }), row = el('div', { className: 'row' }, x); c.append(row);
  try {
    await getTranslator(v => { p.textContent = `Sprachpaket wird einmalig geladen … ${Math.round(v * 100)} %`; });
    const out = []; for (const line of text.split('\n')) out.push(worth(line) ? await tr(line) : line);
    p.textContent = out.join('\n'); row.prepend(el('button', { textContent: 'Kopieren', className: 'pri', onclick: guard(() => copy(p.textContent)) }));
  } catch (e) { p.textContent = e.message; }
  place(c, r);
};

function parseRange(s) {
  const n = S.pages.length, out = new Set();
  for (const p of s.split(',')) { const m = p.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/); if (!m) return null; const a = +m[1], b = +(m[2] || m[1]); if (a < 1 || b > n || a > b) return null; for (let i = a; i <= b; i++) out.add(i - 1); }
  return [...out].sort((a, b) => a - b);
}
$('bTr').onclick = guard(async () => {
  closeEditor(); setMode('select');
  if (!('Translator' in self)) { await dialog(`<h2>Übersetzer fehlt</h2><p>${NO_TR}</p><div class="row"><button class="pri" data-x>Verstanden</button></div>`, () => {}); return; }
  await dialog(`<h2>Englisch → Deutsch</h2><p>Der Text wird im Original-Layout ersetzt. Längere Sätze werden bei Bedarf kleiner gesetzt.</p>
    <div id="trs"><label><input type="radio" name="r" value="cur"> Aktuelle Seite (${S.cur + 1})</label><label><input type="radio" name="r" value="all" checked> Alle Seiten (${S.pages.length})</label><label><input type="radio" name="r" value="rng"> Seiten <input type="text" placeholder="z. B. 1-4, 7" aria-label="Seitenbereich"></label></div>
    <div id="trp" hidden><p id="trm">Übersetzer wird vorbereitet … Beim ersten Mal lädt der Browser das Sprachpaket, das kann ein paar Minuten dauern.</p><progress max="1" value="0"></progress></div>
    <div class="row"><button id="trx">Abbrechen</button><button id="trg" class="pri">Übersetzen</button></div>`, (d, end) => {
    const q = s => d.querySelector(s); let stop = false, busy = false; const ac = new AbortController(), halt = () => { stop = true; ac.abort(); q('#trx').disabled = true; };
    q('[type=text]').onfocus = () => { q('[value=rng]').checked = true; };
    q('#trx').onclick = () => { if (busy) halt(); else end(null); };
    d.oncancel = e => { if (busy) { e.preventDefault(); halt(); } };
    q('#trg').onclick = async () => {
      const v = q('[name=r]:checked').value, list = v === 'cur' ? [S.cur] : v === 'all' ? S.pages.map(p => p.i) : parseRange(q('[type=text]').value);
      if (!list?.length) { toast('Seitenbereich bitte so angeben: 1-4, 7', true); return; }
      busy = true; q('#trs').hidden = true; q('#trp').hidden = false; q('#trg').hidden = true;
      const bar = q('progress'), msg = q('#trm'), empty = [], turned = [], pl = a => `${a.slice(0, 12).join(', ')}${a.length > 12 ? ' …' : ''}`; let done = 0;
      try {
        await getTranslator(v => { bar.value = v; msg.textContent = `Sprachpaket wird einmalig geladen … ${Math.round(v * 100)} %`; }, ac.signal);
        await pdf.setGroup(Date.now());
        for (const i of list) {
          if (stop) break;
          const segs = await pdf.segments(i); if (!segs.length) ((await pdf.textLayer(i)).lines.length ? turned : empty).push(i + 1);
          const ch = []; let k = 0;
          for (const s of segs) {
            if (stop) break;
            msg.textContent = `Seite ${i + 1} (${list.indexOf(i) + 1} von ${list.length})`; bar.value = (list.indexOf(i) + k++ / segs.length) / list.length;
            if (worth(s.text)) { const t = await tr(s.text); if (t && t !== s.text) ch.push({ id: s.id, text: t }); }
          }
          if (ch.length && !stop) { const r = await pdf.replaceText(i, ch, 'Übersetzen'); done++; S.translated = true; changed(r, i); }
        }
        end(true);
        toast((done ? `${done} ${done === 1 ? 'Seite' : 'Seiten'} übersetzt. Rückgängig zeigt wieder das Original.` : 'Kein übersetzbarer Text gefunden.') + (turned.length ? ` Text steht quer, Seite zuerst drehen: ${pl(turned)}.` : '') + (empty.length ? ` Ohne Text (Scan oder leer): Seite ${pl(empty)}.` : ''));
      } catch (e) { end(null); if (e.name !== 'AbortError') toast(e.message, true); } finally { await pdf.setGroup(0); }
    };
  });
});

/* ---------- Werkzeuge ---------- */
function pageMode(P) { P.el.classList.toggle('x', ['note', 'draw', 'edit', 'add', 'sign'].includes(S.mode)); P.el.classList.toggle('draw', S.mode === 'draw'); }
const setMode = guard(async m => {
  await flushInk(); closeEditor(); hideSel(); $('card').hidden = true;
  if (m === 'sign') { const s = await signature(); if (!s) m = 'select'; else { S.sig = s; toast('Auf die Stelle klicken, an die die Unterschrift soll'); } }
  const reload = (S.mode === 'edit') !== (m === 'edit'); S.mode = m;
  document.querySelectorAll('[data-m]').forEach(b => { b.classList.toggle('on', b.dataset.m === m); b.setAttribute('aria-pressed', b.dataset.m === m); });
  for (const P of S.pages) { pageMode(P); if (reload) P.loaded = false; }
  if (reload) pump();
  options();
});
document.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => setMode(b.dataset.m); });

function options() {
  const o = $('opts'), m = S.mode; o.replaceChildren(); o.hidden = !['mark', 'draw', 'note', 'edit', 'add'].includes(m);
  const sw = (list, key) => o.append(...list.map(c => { const b = el('button', { className: 'sw' + (S[key] === c ? ' on' : ''), title: 'Farbe', onclick: () => { S[key] = c; options(); } }); b.style.background = c; b.setAttribute('aria-label', 'Farbe ' + c); return b; }));
  if (m === 'mark') { sw(['#ffd84d', '#8fe388', '#7cc8ff', '#ff9ec4'], 'color'); o.append('Text überstreichen, zum Entfernen im Modus „Auswählen“ anklicken'); }
  if (m === 'draw') { sw(['#d3202a', '#1552c4', '#111111', '#1d8a3a'], 'pen'); const r = el('input', { type: 'range', min: 0.5, max: 10, step: 0.5, value: S.penW, title: 'Strichstärke', oninput: () => { S.penW = +r.value; } }); r.setAttribute('aria-label', 'Strichstärke'); o.append('Stärke', r); }
  if (m === 'note') o.append('Stelle anklicken, an die die Notiz soll');
  if (m === 'edit') o.append('Absatz anklicken und ändern. Leer übernehmen löscht ihn.');
  if (m === 'add') o.append('Stelle anklicken, an der der Text beginnen soll');
}

let ink = null, inkT;
view.addEventListener('pointerdown', e => {
  if (S.mode !== 'draw' || e.button) return; const P = pageOf(e.target); if (!P) return;
  e.preventDefault(); clearTimeout(inkT);
  if (ink && ink.P !== P) flushInk();
  if (!ink) { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'ink'); svg.style.stroke = S.pen; svg.style.strokeWidth = S.penW; P.lay.append(svg); ink = { P, svg, strokes: [], color: S.pen, width: S.penW }; }
  const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'), st = [at(P, e)]; ink.svg.append(pl); ink.strokes.push(st);
  P.el.setPointerCapture(e.pointerId);
  const mv = ev => { for (const c of ev.getCoalescedEvents?.() || [ev]) { const q = at(P, c), l = st.at(-1); if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.7) st.push(q); } pl.setAttribute('points', st.map(p => p.join()).join(' ')); };
  const up = () => { P.el.removeEventListener('pointermove', mv); if (st.length < 2) st.push([st[0][0] + 0.1, st[0][1]]); inkT = setTimeout(flushInk, 900); };
  P.el.addEventListener('pointermove', mv); P.el.addEventListener('pointerup', up, { once: true }); P.el.addEventListener('pointercancel', up, { once: true });
});
async function flushInk() { clearTimeout(inkT); if (!ink) return; const k = ink; ink = null; changed(await pdf.addAnnot(k.P.i, { type: 'Ink', color: k.color, width: k.width, strokes: k.strokes }), k.P.i); }

view.addEventListener('click', guard(async e => {
  const P = pageOf(e.target); if (!P || e.target.closest('.f,.an,.ed')) return;
  const [x, y] = at(P, e), inn = o => x >= o.x0 && x <= o.x1 && y >= o.y0 && y <= o.y1;
  if (S.mode === 'note') { noteCard({ clientX: e.clientX, clientY: e.clientY }, '', async t => { if (t.trim()) changed(await pdf.addAnnot(P.i, { type: 'Text', color: '#ffb020', x, y, text: t }), P.i); setMode('select'); }); return; }
  if (S.mode === 'add') { if (!editor) openEditor(P, { x0: x, y0: y - 8, x1: x + Math.min(240, P.w - x - 8), text: '', style: { size: 12, bold: false, italic: false, serif: false, mono: false, color: '#000000' }, lead: 14.4, add: true }); return; }
  if (S.mode === 'sign' && S.sig) {
    const w = 150, k = w / S.sig.w, h = S.sig.h * k;
    changed(await pdf.addAnnot(P.i, { type: 'Ink', color: '#10207a', width: 1.3, subject: 'Unterschrift', strokes: S.sig.strokes.map(s => s.map(p => [x - w / 2 + p[0] * k, y - h / 2 + p[1] * k])) }), P.i);
    await setMode('select'); toast('Unterschrift anklicken zum Verschieben, am Punkt ziehen für die Größe'); return;
  }
  if (S.mode !== 'select' || !getSelection().isCollapsed) return;
  const a = (P.annots || []).findLast(a => /Highlight|Underline|StrikeOut|Squiggly|Line/.test(a.type) && inn(a));
  if (a) { annotCard(P, a, e); return; }
  const l = (P.links || []).find(inn);
  if (l) { if (l.to >= 0) goto(l.to); else if (/^(https?|mailto):/i.test(l.uri) && confirm('Link öffnen?\n' + l.uri)) window.open(l.uri, '_blank', 'noopener'); }
}));

const pt = e => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });
function noteCard(e, text, save, del) {
  const c = $('card'), t = el('textarea', { value: text, placeholder: 'Notiz' }), close = () => { c.hidden = true; };
  c.replaceChildren(t, el('div', { className: 'row' }, ...(del ? [el('button', { textContent: 'Löschen', onclick: () => { close(); del(); } })] : []), el('button', { textContent: 'Abbrechen', onclick: close }), el('button', { textContent: 'Übernehmen', className: 'pri', onclick: () => { close(); guard(save)(t.value); } })));
  place(c, pt(e)); t.focus();
}
const delAnnot = (P, a) => guard(async () => { $('card').hidden = true; changed(await pdf.editAnnot(P.i, a.id, { del: true }), P.i); })();
function annotCard(P, a, e) {
  if (a.type === 'Text') return noteCard(e, a.text, async t => changed(await pdf.editAnnot(P.i, a.id, { text: t }), P.i), () => delAnnot(P, a));
  const c = $('card'); c.replaceChildren(el('div', { className: 'row' }, el('button', { textContent: 'Löschen', className: 'pri', onclick: () => delAnnot(P, a) }), el('button', { textContent: 'Schließen', onclick: () => { c.hidden = true; } }))); c.style.width = 'auto'; place(c, pt(e)); c.style.width = '';
}
function annotBox(P, a) {
  const e = box(el('div', { className: 'an', title: a.text || (a.type === 'Ink' ? 'Zeichnung' : 'Anmerkung') }), a);
  e.onpointerdown = ev => {
    if (S.mode !== 'select' || ev.button) return; ev.preventDefault(); ev.stopPropagation();
    document.querySelectorAll('.an.on').forEach(x => { x.classList.remove('on'); x.replaceChildren(); });
    const size = ev.target.tagName === 'I', x = ev.clientX, y = ev.clientY; let dx = 0, dy = 0; e.classList.add('on'); if (a.type === 'Ink') e.append(el('i'));
    e.setPointerCapture(ev.pointerId);
    e.onpointermove = m => { dx = (m.clientX - x) / S.scale; dy = (m.clientY - y) / S.scale; if (size) { e.style.width = Math.max(10, a.x1 - a.x0 + dx) + 'px'; e.style.height = (a.y1 - a.y0) * Math.max(10, a.x1 - a.x0 + dx) / (a.x1 - a.x0) + 'px'; } else e.style.transform = `translate(${dx}px,${dy}px)`; };
    e.onpointerup = guard(async u => {
      e.onpointermove = e.onpointerup = null;
      if (Math.hypot(dx, dy) * S.scale < 4) { annotCard(P, a, u); return; }
      changed(await pdf.editAnnot(P.i, a.id, size ? { move: [0, 0], scale: Math.max(10, a.x1 - a.x0 + dx) / (a.x1 - a.x0) } : { move: [dx, dy] }), P.i);
    });
  };
  return e;
}

/* ---------- Text ändern / einfügen ---------- */
let editor = null;
function segBox(P, s) { const e = box(el('div', { className: 'sg', title: 'Absatz ändern' }), { x0: s.x0 - 1.5, y0: s.y0 - 1, x1: s.x1 + 1.5, y1: s.y1 + 1 }); e.onclick = ev => { ev.stopPropagation(); openEditor(P, s); }; return e; }
function closeEditor() { if (editor) { editor.t.remove(); editor = null; options(); } }
function openEditor(P, s) {
  closeEditor();
  const st = { ...s.style }, t = el('textarea', { className: 'ed', value: s.text, spellcheck: true, lang: 'de' });
  const look = () => { t.style.font = `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${st.size}px/${Math.max(s.lead / s.style.size, 1.1)} ${st.mono ? '"Courier New",monospace' : st.serif ? '"Times New Roman",Times,serif' : 'Arial,Helvetica,sans-serif'}`; t.style.color = st.color; };
  t.style.left = s.x0 + 'px'; t.style.top = s.y0 + 'px'; t.style.width = Math.max(s.x1 - s.x0 + 8, 90) + 'px'; look(); P.lay.append(t);
  const grow = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 4 + 'px'; }; t.oninput = grow; grow();
  const ok = guard(async () => {
    const text = t.value, w = t.offsetWidth; closeEditor();
    const r = s.add ? (text.trim() ? await pdf.addText(P.i, { x: s.x0, y: s.y0, w, text, style: st }) : null) : await pdf.replaceText(P.i, [{ id: s.id, text, style: st }]);
    if (r) changed(r, P.i);
  });
  t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') closeEditor(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ok(); };
  editor = { t, P };
  const o = $('opts'); o.hidden = false;
  const size = el('input', { type: 'number', min: 4, max: 96, step: 0.5, value: Math.round(st.size * 10) / 10, oninput: () => { if (+size.value >= 4) { st.size = +size.value; look(); grow(); } } }); size.style.cssText = 'width:64px;height:32px;background:#1c1f21;border:1px solid #3a4044;border-radius:5px;padding:0 6px;color:#e9ecec'; size.setAttribute('aria-label', 'Schriftgröße');
  const tog = (k, l) => { const b = el('button', { textContent: l, onclick: () => { st[k] = !st[k]; b.setAttribute('aria-pressed', st[k]); b.classList.toggle('pri', st[k]); look(); } }); b.classList.toggle('pri', st[k]); return b; };
  const col = el('input', { type: 'color', value: st.color, oninput: () => { st.color = col.value; look(); } }); col.setAttribute('aria-label', 'Textfarbe');
  o.replaceChildren('Größe', size, tog('bold', 'Fett'), tog('italic', 'Kursiv'), tog('serif', 'Serifen'), col, el('button', { textContent: 'Abbrechen', onclick: closeEditor }), el('button', { textContent: 'Übernehmen', className: 'pri', title: 'Strg+Enter', onclick: ok }));
  t.focus({ preventScroll: true });
}

/* ---------- Unterschrift ---------- */
const SIG = 'pdf-reader-unterschrift';
function signature() {
  let old = null; try { old = JSON.parse(localStorage.getItem(SIG)); } catch {}
  return dialog(`<h2>Unterschrift</h2><canvas width="1000" height="400"></canvas><label><input type="checkbox" ${old ? 'checked' : ''}> Auf diesem Gerät merken</label><div class="row"><button id="sgN">Neu zeichnen</button><button data-x>Abbrechen</button><button id="sgO" class="pri">Einsetzen</button></div>`, (d, end) => {
    const cv = d.querySelector('canvas'), g = cv.getContext('2d'); let st = old ? old.strokes.map(s => s.map(p => [p[0] + (1000 - old.w) / 2, p[1] + (400 - old.h) / 2])) : [];
    const draw = () => { g.clearRect(0, 0, 1000, 400); g.lineWidth = 6; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#10207a'; for (const s of st) { g.beginPath(); s.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.stroke(); } }; draw();
    const pos = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * 1000, (e.clientY - b.top) / b.height * 400]; };
    let on = null; cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); on = [pos(e)]; st.push(on); };
    cv.onpointermove = e => { if (on) { for (const c of e.getCoalescedEvents?.() || [e]) on.push(pos(c)); draw(); } }; cv.onpointerup = cv.onpointercancel = () => { on = null; };
    d.querySelector('#sgN').onclick = () => { st = []; draw(); };
    d.querySelector('#sgO').onclick = () => {
      const f = st.filter(s => s.length > 1), a = f.flat(); if (!a.length) { toast('Bitte zuerst unterschreiben', true); return; }
      const x = Math.min(...a.map(p => p[0])), y = Math.min(...a.map(p => p[1])), r = v => Math.round(v * 10) / 10;
      const out = { w: Math.max(...a.map(p => p[0])) - x || 1, h: Math.max(...a.map(p => p[1])) - y, strokes: f.map(s => s.map(p => [r(p[0] - x), r(p[1] - y)])) };
      try { d.querySelector('[type=checkbox]').checked ? localStorage.setItem(SIG, JSON.stringify(out)) : localStorage.removeItem(SIG); } catch {}
      end(out);
    };
  });
}

/* ---------- Seitenleiste ---------- */
const sel = new Set(); let lastSel = 0;
function buildThumbs() {
  for (const i of [...sel]) if (i >= S.pages.length) sel.delete(i);
  const old = $('thumbs').scrollTop;
  $('thumbs').replaceChildren(...S.pages.map(P => {
    const cv = el('canvas', { width: 1, height: 1 }), ck = el('input', { type: 'checkbox', checked: sel.has(P.i) }), t = el('div', { className: 'th', draggable: !mobile }, cv, ck, String(P.i + 1));
    ck.setAttribute('aria-label', `Seite ${P.i + 1} auswählen`);
    const k = Math.min(140 / P.w, 180 / P.h); cv.style.setProperty('--w', P.w * k + 'px'); cv.style.setProperty('--h', P.h * k + 'px');
    P.th = t; P.tcv = cv; P.ck = ck; P.thumb = false; P.tk = k;
    ck.onclick = e => { e.stopPropagation(); if (e.shiftKey) for (let j = Math.min(lastSel, P.i); j <= Math.max(lastSel, P.i); j++) sel.add(j); else ck.checked ? sel.add(P.i) : sel.delete(P.i); lastSel = P.i; markSelPages(); };
    t.onclick = e => { if (e.ctrlKey || e.shiftKey) { e.preventDefault(); ck.checked = !ck.checked; ck.onclick(e); } else { goto(P.i); if (innerWidth < 820) $('side').hidden = true; } };
    t.ondragstart = e => { if (!sel.has(P.i)) { sel.clear(); sel.add(P.i); markSelPages(); } e.dataTransfer.setData('text/x-seite', '1'); e.dataTransfer.effectAllowed = 'move'; };
    const after = e => { const b = t.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; };
    t.ondragover = e => { if (![...e.dataTransfer.types].includes('text/x-seite')) return; e.preventDefault(); e.stopPropagation(); t.classList.toggle('after', after(e)); t.classList.toggle('before', !after(e)); };
    t.ondragleave = () => t.classList.remove('after', 'before');
    t.ondrop = e => { if (![...e.dataTransfer.types].includes('text/x-seite')) return; e.preventDefault(); e.stopPropagation(); t.classList.remove('after', 'before'); moveTo(P.i + (after(e) ? 1 : 0)); };
    return t;
  }));
  $('thumbs').scrollTop = old; markSelPages(); markCur(); thumbPump();
}
const markSelPages = () => { for (const P of S.pages) { P.th?.classList.toggle('sel', sel.has(P.i)); if (P.ck) P.ck.checked = sel.has(P.i); } };
const markCur = () => { for (const P of S.pages) P.th?.classList.toggle('cur', P.i === S.cur); };
let tp = false;
async function thumbPump() {
  if (tp || $('side').hidden || $('thumbs').hidden) return; tp = true;
  try { for (;;) {
    const v = $('thumbs').getBoundingClientRect(), P = S.pages.find(P => { if (P.thumb || !P.th) return false; const b = P.th.getBoundingClientRect(); return b.bottom > v.top - 200 && b.top < v.bottom + 200; });
    if (!P) break; P.thumb = true;
    const r = await pdf.render(P.i, P.tk * Math.min(devicePixelRatio, 2)); P.tcv.width = r.w; P.tcv.height = r.h; P.tcv.getContext('2d').putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
  } } catch (e) { console.error(e); } tp = false;
}
$('thumbs').addEventListener('scroll', thumbPump);
function side(on, tab) { $('side').hidden = !on; if (tab) { const o = tab === 'o'; $('thumbs').hidden = $('pact').hidden = o; $('outline').hidden = !o; $('tO').classList.toggle('on', o); $('tP').classList.toggle('on', !o); } thumbPump(); }
$('bSide').onclick = () => side($('side').hidden); $('bPages').onclick = () => side($('side').hidden || $('thumbs').hidden, 'p'); $('tP').onclick = () => side(true, 'p'); $('tO').onclick = () => side(true, 'o');
function buildOutline(list) {
  const out = []; const add = (l, d) => { for (const o of l) { const b = el('button', { textContent: o.title, onclick: () => { if (o.page >= 0) goto(o.page); if (innerWidth < 820) $('side').hidden = true; } }); b.style.paddingLeft = 8 + d * 14 + 'px'; out.push(b); add(o.down, d + 1); } };
  add(list || [], 0); $('outline').replaceChildren(...(out.length ? out : [el('p', { textContent: 'Dieses PDF hat kein Inhaltsverzeichnis.' })]));
}
function goto(i) { i = clamp(i, 0, S.pages.length - 1); const b = S.pages[i].el.getBoundingClientRect(), v = view.getBoundingClientRect(); view.scrollBy(0, b.top - v.top - 8); }
const chosen = () => sel.size ? [...sel].sort((a, b) => a - b) : [S.cur];
const moveTo = guard(async to => {
  const c = chosen(), n = S.pages.length, rest = [...Array(n).keys()].filter(i => !sel.has(i) && !(c.length === 1 && c[0] === i)), k = rest.filter(i => i < to).length;
  const order = [...rest.slice(0, k), ...c, ...rest.slice(k)]; if (order.every((v, i) => v === i)) return;
  sel.clear(); c.forEach((_, j) => sel.add(k + j)); changed(await pdf.reorder(order)); goto(k);
});
const pageAct = {
  left: async c => changed(await pdf.rotate(c, -90)), right: async c => changed(await pdf.rotate(c, 90)),
  up: c => moveTo(Math.max(0, c[0] - 1)), down: c => moveTo(Math.min(S.pages.length, c.at(-1) + 2)),
  del: async c => { const r = await pdf.remove(c); sel.clear(); changed(r); toast(`${c.length} ${c.length === 1 ? 'Seite' : 'Seiten'} gelöscht, Strg+Z holt sie zurück`); },
  ins: async c => {
    const f = await pickFile(); if (!f) return; const by = new Uint8Array(await f.file.arrayBuffer()); let pw, r;
    while ((r = await pdf.insertPdf(c.at(-1) + 1, by, pw)).needsPassword) { pw = await askPassword(r.wrong); if (pw === null) return; }
    sel.clear(); changed(r); toast(`${r.inserted} Seiten eingefügt`);
  },
  ext: async c => { const name = S.name.replace(/\.pdf$/i, '') + `_Seite_${c.map(i => i + 1).join('_').slice(0, 40)}.pdf`; await writeOut(name, () => pdf.extract(c)); },
};
document.querySelectorAll('[data-p]').forEach(b => { b.onclick = guard(async () => { await flushInk(); closeEditor(); await pageAct[b.dataset.p](chosen()); }); });

/* ---------- Suche ---------- */
function drawHits(P) {
  P.lay.querySelectorAll('.hit').forEach(h => h.remove());
  S.hits.forEach((h, k) => { if (h.page === P.i) for (const r of h.rects) P.lay.prepend(box(el('div', { className: 'hit' + (k === S.hit ? ' on' : '') }), { x0: r[0], y0: r[1], x1: r[2], y1: r[3] })); });
}
const showHits = () => { S.pages.forEach(P => { if (P.loaded) drawHits(P); }); $('hits').textContent = $('q').value ? (S.hits.length ? `${S.hit + 1} von ${S.hits.length}` : 'Keine Treffer') : ''; };
function gotoHit(k) { if (!S.hits.length) return; S.hit = (k + S.hits.length) % S.hits.length; const h = S.hits[S.hit], b = S.pages[h.page].el.getBoundingClientRect(), v = view.getBoundingClientRect(); view.scrollBy(0, b.top + h.rects[0][1] * S.scale - v.top - v.height / 3); showHits(); }
let qT; $('q').oninput = () => { clearTimeout(qT); qT = setTimeout(guard(async () => { const q = $('q').value.trim(); S.hits = q.length > 1 ? await pdf.search(q) : []; S.hit = -1; const k = S.hits.findIndex(h => h.page >= S.cur); showHits(); gotoHit(Math.max(0, k)); }), 250); };
$('q').onkeydown = e => { if (e.key === 'Enter') gotoHit(S.hit + (e.shiftKey ? -1 : 1)); if (e.key === 'Escape') closeFind(); };
$('fNext').onclick = () => gotoHit(S.hit + 1); $('fPrev').onclick = () => gotoHit(S.hit - 1);
function closeFind() { $('find').hidden = true; $('q').value = ''; S.hits = []; S.hit = -1; showHits(); } $('fX').onclick = closeFind;
const openFind = () => { $('find').hidden = false; $('q').focus(); $('q').select(); }; $('bFind').onclick = () => $('find').hidden ? openFind() : closeFind();

/* ---------- Speichern ---------- */
async function writeOut(name, make) { // zuerst Ziel wählen: der Dialog braucht den frischen Klick
  if ('showSaveFilePicker' in window) {
    const h = await showSaveFilePicker({ suggestedName: name, types: TYPES }); await writeTo(h, await make()); return h;
  }
  const u = URL.createObjectURL(new Blob([await make()], { type: 'application/pdf' })), a = el('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); return null;
}
async function writeTo(h, bytes) { const w = await h.createWritable(); await w.write(bytes); await w.close(); }
async function commit() { document.activeElement?.closest?.('.f') && document.activeElement.blur(); if (editor) throw new Error('Zuerst den offenen Text übernehmen oder abbrechen'); await flushInk(); }
const save = guard(async as => {
  if (!S.pages.length) return; await commit();
  if (!as && S.handle && !S.translated) { // eine Übersetzung überschreibt nie ungefragt das Original
    if ((await S.handle.requestPermission?.({ mode: 'readwrite' })) === 'denied') throw new Error('Ohne Schreibrecht kann die Datei nicht überschrieben werden. Nimm „Speichern unter“.');
    await writeTo(S.handle, await pdf.save()); S.dirty = false; title(); toast('Gespeichert: ' + S.name); return;
  }
  const base = S.name.replace(/\.pdf$/i, ''), name = S.translated && !/_DE$/.test(base) ? base + '_DE.pdf' : base + '.pdf';
  const h = await writeOut(name, () => pdf.save());
  S.dirty = false; if (h) { S.handle = h; S.name = h.name; S.translated = false; } title(); toast(h ? 'Gespeichert: ' + h.name : 'In den Download-Ordner gespeichert: ' + name);
});
$('bSave').onclick = () => save(false);
const menu = fn => () => { $('menu').hidden = true; fn(); };
$('bMore').onclick = e => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('menu').hidden = true; });
$('mSaveAs').onclick = menu(() => save(true));
const print = guard(async () => { await commit(); const u = URL.createObjectURL(new Blob([await pdf.save()], { type: 'application/pdf' })); if (mobile) { window.open(u); return; } $('prt')?.remove(); const f = el('iframe', { id: 'prt', src: u }); f.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;border:0;right:0;bottom:0'; f.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); }; document.body.append(f); });
$('mPrint').onclick = menu(print);
$('mAllText').onclick = menu(guard(async () => { const out = []; for (const P of S.pages) { const t = await pdf.textLayer(P.i); out.push(joinLines(t.lines.map(L => ({ t: L.w.map(w => w[0]).join(''), L, P })))); } await copy(out.join('\n\n')); }));
addEventListener('beforeunload', e => { if (S.dirty) e.preventDefault(); });

const step = fn => guard(async () => { await flushInk(); closeEditor(); const y = view.scrollTop, r = await pdf[fn](); sel.clear(); changed(r); view.scrollTop = y; });
const undo = step('undo'), redo = step('redo'); $('bUndo').onclick = undo; $('bRedo').onclick = redo;

/* ---------- Bedienung ---------- */
$('bOpen').onclick = $('bOpen2').onclick = openPick;
$('bIn').onclick = () => zoomTo(S.scale * 1.2); $('bOut').onclick = () => zoomTo(S.scale / 1.2); $('bFit').onclick = () => { const i = S.cur; S.fit = true; relayout(); goto(i); };
$('pageNo').onchange = () => { const n = parseInt($('pageNo').value, 10); if (n) goto(n - 1); $('pageNo').blur(); }; $('pageNo').onfocus = () => $('pageNo').select();
view.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoomTo(S.scale * Math.exp(-clamp(e.deltaY, -80, 80) / 260), e.clientX, e.clientY); } }, { passive: false });
let pinch = null; const pd = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
view.addEventListener('touchstart', e => { if (e.touches.length === 2 && S.mode !== 'draw') pinch = { d: pd(e.touches), s: S.scale }; }, { passive: true });
view.addEventListener('touchmove', e => { if (pinch && e.touches.length === 2) { e.preventDefault(); const t = e.touches; zoomTo(pinch.s * pd(t) / pinch.d, (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2); } }, { passive: false });
view.addEventListener('touchend', () => { pinch = null; });
addEventListener('keydown', e => {
  const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), inField = e.target.closest?.('input,textarea,select,dialog');
  if (c && k === 'o') { e.preventDefault(); openPick(); }
  else if (!S.pages.length || $('dlg').open) return;
  else if (c && k === 's') { e.preventDefault(); save(e.shiftKey); }
  else if (c && k === 'p') { e.preventDefault(); print(); }
  else if (c && k === 'f') { e.preventDefault(); openFind(); }
  else if (c && (k === '+' || k === '=')) { e.preventDefault(); zoomTo(S.scale * 1.2); }
  else if (c && k === '-') { e.preventDefault(); zoomTo(S.scale / 1.2); }
  else if (c && k === '0') { e.preventDefault(); $('bFit').click(); }
  else if (inField) return;
  else if (c && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (c && (k === 'y' || k === 'z')) { e.preventDefault(); redo(); }
  else if (c && k === 'a') { e.preventDefault(); const L = (S.pages[S.cur].lines || []).filter(l => l.spans?.length); if (L.length) { const z = L.at(-1).spans.at(-1).firstChild; getSelection().setBaseAndExtent(L[0].spans[0].firstChild, 0, z, z.length); selEnd(); } }
  else if (k === 'escape') { hideSel(); $('card').hidden = true; getSelection().removeAllRanges(); if (S.mode !== 'select') setMode('select'); }
});
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', guard(async e => {
  document.body.classList.remove('drop'); const it = [...e.dataTransfer.items].find(i => i.kind === 'file'); if (!it) return; e.preventDefault();
  const f = it.getAsFile(), h = await it.getAsFileSystemHandle?.().catch(() => null); await loadFile(f, h?.kind === 'file' ? h : null);
}));

/* ---------- Installation, Dateizuordnung, Teilen ---------- */
let inst; addEventListener('beforeinstallprompt', e => { e.preventDefault(); inst = e; $('mInstall').hidden = false; if (!$('bInst')) $('start').append(el('button', { id: 'bInst', textContent: 'Als Programm installieren', onclick: () => inst.prompt() })); });
addEventListener('appinstalled', () => { $('mInstall').hidden = true; $('bInst')?.remove(); }); $('mInstall').onclick = menu(() => inst?.prompt());
window.launchQueue?.setConsumer(guard(async p => { if (p.files?.length) await loadFile(await p.files[0].getFile(), p.files[0]); }));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(e => console.warn('Offline-Modus nicht verfügbar', e));
if (new URLSearchParams(location.search).has('geteilt')) guard(async () => {
  history.replaceState(null, '', './index.html'); const c = await caches.open('pdf-reader-teilen'), r = await c.match('./geteilt'); if (!r) return;
  const n = decodeURIComponent(r.headers.get('x-name')); await c.delete('./geteilt'); await loadFile(new File([await r.blob()], n));
})();
