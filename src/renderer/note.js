'use strict';
const params = new URLSearchParams(location.search);
let id = params.get('id');
const $ = (s) => document.querySelector(s);
const noteEl = $('#note'), editor = $('#editor'), palette = $('#palette');
const btnPin = $('#btnPin'), btnDel = $('#btnDelete'), edgeLabel = $('#edgeLabel');
const COLORS = ['lemon', 'peach', 'mint', 'sky', 'lilac', 'rose', 'graphite'];

let lastHtml = '', fontSize = 15, pinned = false, leaving = false, saveTimer;

// ---------- palette ----------
COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'dot';
  b.dataset.color = c;
  b.title = c[0].toUpperCase() + c.slice(1);
  b.style.setProperty('--i', i);
  b.addEventListener('click', () => {
    setColor(c);
    togglePalette(false);
  });
  palette.append(b);
});

function togglePalette(open = !palette.classList.contains('open')) {
  palette.classList.toggle('open', open);
  $('#btnColor').classList.toggle('on', open);
}

function setColor(c) {
  if (c === noteEl.dataset.color) return;
  noteEl.dataset.color = c;
  markDot(c);
  api.update(id, { color: c });
}
const markDot = (c) => palette.querySelectorAll('.dot').forEach((d) => d.classList.toggle('sel', d.dataset.color === c));

// ---------- load ----------
async function init() {
  const n = await api.get(id);
  if (!n) return api.close(id);
  noteEl.dataset.color = n.color;
  editor.innerHTML = n.html || '';
  lastHtml = editor.innerHTML;
  fontSize = n.fontSize || 15;
  editor.style.fontSize = fontSize + 'px';
  setPinned(!!n.pinned);
  markDot(n.color);
  if (n.tuck) applyMode(n.tuck, 'tuck');
  refresh();
  noteEl.classList.remove('loading');
  api.ready();
  if (document.hasFocus()) noteEl.classList.add('focused');
  if (!n.html) focusEnd();
}
// a pre-loaded spare window waits to be handed a note
if (params.get('spare')) api.onAssign((nid) => { id = nid; init(); });
else init();

function focusEnd() {
  editor.focus();
  const r = document.createRange();
  r.selectNodeContents(editor);
  r.collapse(false);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

// ---------- saving ----------
// the note's first line, read from the markup (innerText skips text hidden while tucked)
const decoder = document.createElement('textarea');
function firstLine() {
  decoder.innerHTML = editor.innerHTML.replace(/<(br|\/div|\/p|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '');
  return decoder.value.split('\n').map((l) => l.trim()).find(Boolean) || '';
}
let label = '';
function refresh() {
  const empty = editor.textContent.trim() === '' && !editor.querySelector('li');
  editor.classList.toggle('empty', empty);
  label = firstLine();
  document.title = label.slice(0, 60) || 'Note';
  setEdgeLabel();
}
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
function flush() {
  clearTimeout(saveTimer);
  if (leaving) return;
  const html = editor.innerHTML;
  if (html !== lastHtml) { lastHtml = html; api.update(id, { html }); }
}
function afterEdit() { refresh(); updateToolState(); queueSave(); }

editor.addEventListener('input', () => { fixChecklists(); afterEdit(); });
window.addEventListener('beforeunload', flush);

// paste as plain text so notes stay clean
editor.addEventListener('paste', (e) => {
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
});
editor.addEventListener('drop', (e) => {
  const text = e.dataTransfer.getData('text/plain');
  if (!text) return e.preventDefault();
});

// ---------- formatting ----------
function currentList() {
  const s = getSelection();
  if (!s.rangeCount) return null;
  let n = s.anchorNode;
  if (n && n.nodeType !== 1) n = n.parentElement;
  const ul = n && n.closest('ul');
  return ul && editor.contains(ul) ? ul : null;
}

function toggleList(kind) {
  const ul = currentList();
  if (ul) {
    const isCheck = ul.classList.contains('checklist');
    if ((kind === 'check') === isCheck) {
      document.execCommand('insertUnorderedList'); // remove the list
    } else {
      ul.classList.toggle('checklist', kind === 'check');
      fixChecklists();
    }
    return;
  }
  document.execCommand('insertUnorderedList');
  const made = currentList();
  if (made && kind === 'check') { made.classList.add('checklist'); fixChecklists(); }
}

function fixChecklists() {
  editor.querySelectorAll('ul.checklist > li:not([data-checked])').forEach((li) => (li.dataset.checked = 'false'));
  // a fresh item created by pressing Enter on a ticked one inherits the tick, so clear it
  const ul = currentList();
  const s = getSelection();
  const li = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest('li');
  if (ul && li && ul.classList.contains('checklist') && li.dataset.checked === 'true' && li.textContent === '') {
    li.dataset.checked = 'false';
  }
}

function exec(cmd) {
  editor.focus();
  if (cmd === 'check' || cmd === 'bullet') toggleList(cmd);
  else document.execCommand(cmd);
  afterEdit();
}

function updateToolState() {
  document.querySelectorAll('.tbtn[data-cmd]').forEach((b) => {
    const cmd = b.dataset.cmd;
    let on = false;
    if (cmd === 'check' || cmd === 'bullet') {
      const ul = currentList();
      on = !!ul && ul.classList.contains('checklist') === (cmd === 'check');
    } else {
      try { on = document.queryCommandState(cmd); } catch { on = false; }
    }
    b.classList.toggle('on', on);
  });
}
document.addEventListener('selectionchange', () => {
  if (editor.contains(getSelection().anchorNode)) updateToolState();
});

document.querySelectorAll('.tbtn[data-cmd]').forEach((b) => {
  b.addEventListener('mousedown', (e) => { e.preventDefault(); exec(b.dataset.cmd); });
});

// tick / untick checklist items
editor.addEventListener('mousedown', (e) => {
  const li = e.target.closest && e.target.closest('ul.checklist > li');
  if (!li) return;
  if (e.clientX - li.getBoundingClientRect().left > 24) return;
  e.preventDefault();
  li.dataset.checked = li.dataset.checked === 'true' ? 'false' : 'true';
  afterEdit();
});

// markdown-ish shortcuts: "[] " → checklist, "- " or "* " → bullets
editor.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || e.ctrlKey || e.altKey) return;
  const s = getSelection();
  if (!s.isCollapsed) return;
  const node = s.anchorNode;
  if (!node || node.nodeType !== 3 || node.previousSibling) return;
  if (node.parentElement.closest('li')) return;
  const m = /^(\[\s?\]|-|\*)$/.exec(node.textContent.slice(0, s.anchorOffset));
  if (!m) return;
  e.preventDefault();
  const rest = node.textContent.slice(s.anchorOffset);
  const r = document.createRange();
  if (rest) {
    node.textContent = rest;
    r.setStart(node, 0);
  } else {
    const br = document.createElement('br');
    node.replaceWith(br);
    r.setStartBefore(br);
  }
  r.collapse(true);
  s.removeAllRanges();
  s.addRange(r);
  toggleList(m[1] === '-' || m[1] === '*' ? 'bullet' : 'check');
  afterEdit();
});

// ---------- text size ----------
function zoom(d) {
  fontSize = d === 0 ? 15 : Math.min(30, Math.max(11, fontSize + d));
  editor.style.fontSize = fontSize + 'px';
  api.update(id, { fontSize });
}
editor.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1 : -1);
}, { passive: false });

// ---------- header actions ----------
function setPinned(on) {
  pinned = on;
  btnPin.classList.toggle('on', on);
  btnPin.title = on ? 'Unpin (stop keeping on top)' : 'Keep on top';
}
btnPin.addEventListener('click', () => { setPinned(!pinned); api.pin(id, pinned); });
$('#btnNew').addEventListener('click', () => api.create(id));
$('#btnHub').addEventListener('click', () => api.showHub());
$('#btnColor').addEventListener('click', () => togglePalette());
$('#btnClose').addEventListener('click', closeNote);
$('#btnHide').addEventListener('click', hideNote);

function hideNote() {
  if (leaving) return;
  flush();
  togglePalette(false);
  api.hide(id);
}

function deleteNote() {
  if (leaving) return;
  leaving = true;
  clearTimeout(saveTimer);
  api.remove(id);
}
btnDel.addEventListener('click', deleteNote);

function closeNote() {
  if (leaving) return;
  // closing an empty note just throws it away, like paper
  if (editor.textContent.trim() === '' && !editor.querySelector('li')) return deleteNote();
  flush();
  leaving = true;
  api.close(id);
}

// ---------- peek (tucked on a screen edge) ----------
// tucked → hover peeks → click opens → leave/blur hides again
// Hover modes are applied here at once (the CSS transition starts on this frame) and then reported to main,
// which moves/raises the window and echoes its authoritative mode back via onMode.
let tuck = null, mode = null, retractTimer = null, ignoring = false, strip = null, pointer = null;
// main refuses a peek when another card covers this one under the cursor; then hold off briefly, so forwarded
// mousemoves can't turn into a request per event (a time limit, so it can never block a real hover for long)
let asked = null, refusedAt = -1e9;
const MARGIN = 14, TUCK_SHIFT = 170; // must match main.js MARGIN and the translate() in note.css
function setLocalMode(m) { asked = m; applyMode(tuck, m); api.setMode(id, m); }
// peek the moment the mouse is over the card
function wantPeek() {
  clearTimeout(retractTimer); retractTimer = null;
  if (tuck && mode === 'tuck' && performance.now() - refusedAt > 200) setLocalMode('peek');
}
function leaveCard(delay) {
  if (!tuck || mode === 'tuck' || retractTimer || (mode === 'open' && document.hasFocus())) return;
  retractTimer = setTimeout(() => { retractTimer = null; if (tuck && mode !== 'tuck') setLocalMode('tuck'); }, delay);
}
function setIgnore(on) { if (on !== ignoring) { ignoring = on; api.ignore(on); } }
// Hit-test against the card's resting rect for the current mode: pure arithmetic, no layout read per mousemove,
// and stable while the transform is mid-transition. Tucked, only this card's own uncovered strip of the stack
// counts: covered windows still receive forwarded mousemoves, so the whole card would peek the ones beneath.
function overCard(x, y) {
  let l = MARGIN, t = MARGIN, r = innerWidth - MARGIN, b = innerHeight - MARGIN;
  if (tuck && mode === 'tuck') {
    if (tuck === 'right') { l += TUCK_SHIFT; r += TUCK_SHIFT; } else if (tuck === 'left') { l -= TUCK_SHIFT; r -= TUCK_SHIFT; }
    else if (tuck === 'bottom') { t += TUCK_SHIFT; b += TUCK_SHIFT; } else { t -= TUCK_SHIFT; b -= TUCK_SHIFT; }
    if (strip && (tuck === 'left' || tuck === 'right')) { t = Math.max(t, strip.lo); b = Math.min(b, strip.hi); }
    else if (strip) { l = Math.max(l, strip.lo); r = Math.min(r, strip.hi); }
  }
  return x >= l && x < r && y >= t && y < b;
}
const cover = $('#cover');
function applyMode(side, m) {
  if (side === tuck && m === mode) return; // echo of a mode already applied: keep any pending retract
  clearTimeout(retractTimer); retractTimer = null;
  tuck = side; mode = m;
  if (side) { noteEl.dataset.tuck = side; noteEl.dataset.mode = m; }
  else { delete noteEl.dataset.tuck; delete noteEl.dataset.mode; strip = null; }
  if (m && m !== 'open') {
    togglePalette(false);
    if (document.activeElement === editor) editor.blur(); // no typing into a note hidden on the edge
  }
  // decide from where the pointer last was, not blindly: a card tucked under a resting cursor must stay hoverable
  setIgnore(!!side && m !== 'open' && !(pointer && overCard(pointer.x, pointer.y)));
  setEdgeLabel();
}
api.onMode((side, m) => {
  if (asked === 'peek' && mode === 'peek' && m === 'tuck') refusedAt = performance.now();
  asked = null;
  applyMode(side, m);
});
// where this card's visible strip is in an edge stack, so its tab, title and hit area sit inside it
api.onTab((pos, len) => {
  strip = { lo: pos - len / 2, hi: pos + len / 2 }; // window coords
  noteEl.style.setProperty('--tab', pos - MARGIN + 'px'); // window coords -> card coords
  noteEl.style.setProperty('--strip', len + 'px');
});
function setEdgeLabel() {
  if (!tuck) return;
  const t = (label || 'Empty note').slice(0, 40);
  if (edgeLabel.textContent !== t) edgeLabel.textContent = t;
}
// while tucked, the window is mostly empty glass: mouse events pass through it except over the card
document.addEventListener('mousemove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (!tuck || mode === 'open') return setIgnore(false);
  const over = overCard(e.clientX, e.clientY);
  setIgnore(!over);
  if (over) wantPeek(); else leaveCard(450);
});
document.documentElement.addEventListener('mouseleave', () => { pointer = null; leaveCard(mode === 'open' ? 900 : 450); });
cover.addEventListener('mousedown', (e) => {
  e.preventDefault();
  setLocalMode('open');
  setTimeout(() => focusEnd(), 120);
});

// ---------- focus & keys ----------
window.addEventListener('focus', () => noteEl.classList.add('focused'));
window.addEventListener('blur', () => {
  noteEl.classList.remove('focused');
  togglePalette(false);
  flush();
  if (tuck && mode === 'open') setLocalMode('tuck');
});

document.addEventListener('mousedown', (e) => {
  if (palette.classList.contains('open') && !palette.contains(e.target) && !e.target.closest('#btnColor')) togglePalette(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { togglePalette(false); return; }
  if (!e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const act = {
    n: () => api.create(id),
    w: closeNote,
    h: hideNote,
    d: deleteNote,
    '=': () => zoom(1), '+': () => zoom(1), '-': () => zoom(-1), '0': () => zoom(0),
  };
  if (e.shiftKey && k === 'x') { e.preventDefault(); return exec('strikeThrough'); }
  if (e.shiftKey && k === 'l') { e.preventDefault(); return exec('check'); }
  if (act[k]) { e.preventDefault(); act[k](); }
});

// ---------- resize grip ----------
const grip = $('#grip');
grip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const sx = e.screenX, sy = e.screenY, w = window.outerWidth, h = window.outerHeight;
  let raf = 0;
  const move = (ev) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => api.resize(w + ev.screenX - sx, h + ev.screenY - sy));
  };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
});
