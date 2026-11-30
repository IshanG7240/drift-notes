'use strict';
const id = new URLSearchParams(location.search).get('id');
const $ = (s) => document.querySelector(s);
const noteEl = $('#note'), editor = $('#editor'), palette = $('#palette');
const btnPin = $('#btnPin'), btnDel = $('#btnDelete');
const COLORS = ['lemon', 'peach', 'mint', 'sky', 'lilac', 'rose', 'graphite'];
const SPRING = 'cubic-bezier(.2,.9,.25,1.12)';

let lastHtml = '', fontSize = 15, pinned = false, leaving = false, saveTimer, delTimer;

// ---------- palette ----------
COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'dot';
  b.dataset.color = c;
  b.title = c[0].toUpperCase() + c.slice(1);
  b.style.setProperty('--i', i);
  b.addEventListener('click', () => {
    const r = b.getBoundingClientRect(), n = noteEl.getBoundingClientRect();
    setColor(c, r.left + r.width / 2 - n.left, r.top + r.height / 2 - n.top);
    setTimeout(() => togglePalette(false), 120);
  });
  palette.append(b);
});

function togglePalette(open = !palette.classList.contains('open')) {
  palette.classList.toggle('open', open);
  $('#btnColor').classList.toggle('on', open);
}

function setColor(c, x, y) {
  if (c === noteEl.dataset.color) return;
  const wash = document.createElement('div');
  wash.className = 'wash';
  wash.dataset.color = c;
  wash.style.setProperty('--x', x + 'px');
  wash.style.setProperty('--y', y + 'px');
  noteEl.prepend(wash);
  wash.addEventListener('animationend', () => {
    noteEl.dataset.color = c;
    wash.remove();
  });
  markDot(c);
  api.update(id, { color: c });
}
const markDot = (c) => palette.querySelectorAll('.dot').forEach((d) => d.classList.toggle('sel', d.dataset.color === c));

// ---------- load ----------
(async function init() {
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
  requestAnimationFrame(() => {
    noteEl.classList.remove('loading');
    noteEl.animate(
      [{ opacity: 0, transform: 'scale(.9) translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 520, easing: SPRING },
    );
    if (document.hasFocus()) noteEl.classList.add('focused');
    if (!n.html) focusEnd();
  });
})();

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
function refresh() {
  const empty = editor.textContent.trim() === '' && !editor.querySelector('li');
  editor.classList.toggle('empty', empty);
  const first = editor.innerText.split('\n').find((l) => l.trim());
  document.title = first ? first.trim().slice(0, 60) : 'Note';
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
  editor.animate([{ opacity: .6 }, { opacity: 1 }], { duration: 180 });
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
  noteEl.animate(
    [{ transform: 'none' }, { transform: 'scale(.96)' }, { transform: 'none' }],
    { duration: 380, easing: 'cubic-bezier(.3,1.4,.5,1)' },
  );
  api.hide(id);
}

function askDelete() {
  if (btnDel.classList.contains('confirm')) return deleteNote();
  btnDel.classList.add('confirm');
  clearTimeout(delTimer);
  delTimer = setTimeout(() => btnDel.classList.remove('confirm'), 2600);
}
btnDel.addEventListener('click', askDelete);

function vanish(frames, duration, easing) {
  return new Promise((res) => {
    noteEl.animate(frames, { duration, easing, fill: 'forwards' }).onfinish = res;
  });
}

async function deleteNote(alreadyRemoved = false) {
  if (leaving) return;
  leaving = true;
  clearTimeout(saveTimer);
  await vanish(
    [{ opacity: 1, transform: 'none', filter: 'blur(0)' },
     { opacity: 0, transform: 'scale(.8) rotate(-4deg) translateY(18px)', filter: 'blur(4px)' }],
    320, 'cubic-bezier(.55,0,.75,.2)',
  );
  if (!alreadyRemoved) api.remove(id);
}

async function closeNote() {
  if (leaving) return;
  // closing an empty note just throws it away, like paper
  if (editor.textContent.trim() === '' && !editor.querySelector('li')) return deleteNote();
  flush();
  leaving = true;
  await vanish(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.92) translateY(6px)' }],
    190, 'cubic-bezier(.4,0,1,1)',
  );
  api.close(id);
}

api.onBye(() => deleteNote(true));
api.onFlash(() => {
  noteEl.animate(
    [{ transform: 'none' }, { transform: 'scale(1.035) rotate(-.6deg)' }, { transform: 'scale(.99) rotate(.4deg)' }, { transform: 'none' }],
    { duration: 520, easing: 'ease-in-out' },
  );
});

// ---------- peek (tucked on a screen edge) ----------
// tucked → hover peeks → click opens → leave/blur hides again
let tuck = null, mode = null, retractTimer;
const cover = $('#cover');
function applyMode(side, m) {
  tuck = side; mode = m;
  if (side) { noteEl.dataset.tuck = side; noteEl.dataset.mode = m; }
  else { delete noteEl.dataset.tuck; delete noteEl.dataset.mode; }
  if (m && m !== 'open') togglePalette(false);
}
api.onMode(applyMode);
// mouseenter can be missed when the window slides under a still cursor, so movement counts too
document.addEventListener('mousemove', () => {
  clearTimeout(retractTimer);
  if (tuck && mode === 'tuck') api.setMode(id, 'peek');
});
document.documentElement.addEventListener('mouseenter', () => {
  clearTimeout(retractTimer);
  if (tuck && mode === 'tuck') api.setMode(id, 'peek');
});
document.documentElement.addEventListener('mouseleave', () => {
  if (!tuck || (mode === 'open' && document.hasFocus())) return;
  retractTimer = setTimeout(() => api.setMode(id, 'tuck'), mode === 'open' ? 500 : 280);
});
cover.addEventListener('mousedown', (e) => {
  e.preventDefault();
  api.setMode(id, 'open');
  setTimeout(() => focusEnd(), 120);
});

// ---------- focus & keys ----------
window.addEventListener('focus', () => noteEl.classList.add('focused'));
window.addEventListener('blur', () => {
  noteEl.classList.remove('focused');
  togglePalette(false);
  flush();
  if (tuck && mode === 'open') api.setMode(id, 'tuck');
});

document.addEventListener('mousedown', (e) => {
  if (palette.classList.contains('open') && !palette.contains(e.target) && !e.target.closest('#btnColor')) togglePalette(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { togglePalette(false); btnDel.classList.remove('confirm'); return; }
  if (!e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const act = {
    n: () => api.create(id),
    w: closeNote,
    h: hideNote,
    d: askDelete,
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
