'use strict';
const $ = (s) => document.querySelector(s);
const list = $('#list'), search = $('#search'), empty = $('#empty');
let notes = [], trash = [], inTrash = false;

const ICON = {
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>',
};

Promise.all([api.list(), api.trash()]).then(([n, t]) => { notes = n; trash = t; render(); });
api.onChanged((n, t) => { notes = n; trash = t; render(); });

// ---------- text helpers ----------
function toText(html) {
  const body = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html').body;
  body.querySelectorAll('ul.checklist > li').forEach((li) => li.prepend(li.dataset.checked === 'true' ? '☑ ' : '☐ '));
  body.querySelectorAll('ul:not(.checklist) > li').forEach((li) => li.prepend('• '));
  body.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  body.querySelectorAll('div, p, li').forEach((el) => el.append('\n'));
  return body.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function highlight(text, q) {
  if (!q) return esc(text);
  const lower = text.toLowerCase();
  let out = '', i = 0, j;
  while ((j = lower.indexOf(q, i)) !== -1) {
    out += esc(text.slice(i, j)) + '<mark>' + esc(text.slice(j, j + q.length)) + '</mark>';
    i = j + q.length;
  }
  return out + esc(text.slice(i));
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 45) return 'Just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  const d = new Date(ts);
  if (s < 6 * 86400) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ---------- cards ----------
const btn = (cls, label, icon) => `<button class="del ${cls}" title="${label}">${icon}<span>${label}</span></button>`;
const RESTORE = '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>';

function makeCard(n, text, q) {
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.id = n.id;
  el.dataset.color = n.color;
  const [first = '', ...rest] = text.split('\n');
  const meta = inTrash
    ? `<span class="time">Deleted ${ago(n.deletedAt || n.updatedAt)}</span>`
    : (n.open ? '<span class="live" title="Open on desktop"></span>' : '') +
      `<span class="time">${ago(n.updatedAt)}</span>` +
      (n.pinned ? `<span class="badge">${ICON.pin}On top</span>` : '');
  el.innerHTML = `<div class="meta">${meta}</div>
    <div class="title${first ? '' : ' dim'}">${first ? highlight(first, q) : 'Empty note'}</div>
    <div class="body">${highlight(rest.join('\n').trim(), q)}</div>` +
    (inTrash
      ? `<div class="acts">${btn('restore', 'Restore', RESTORE)}${btn('purge', 'Delete', ICON.trash)}</div>`
      : btn('del-note', 'Delete', ICON.trash));
  return el;
}

function render() {
  const q = search.value.trim().toLowerCase();
  $('.search').classList.toggle('has', !!q);
  const src = inTrash ? trash : notes;
  const items = [...src]
    .sort((a, b) => (inTrash ? b.deletedAt - a.deletedAt : b.updatedAt - a.updatedAt))
    .map((n) => ({ n, text: toText(n.html) }))
    .filter(({ text }) => !q || text.toLowerCase().includes(q));

  list.replaceChildren(...items.map(({ n, text }) => makeCard(n, text, q)));

  empty.hidden = items.length > 0;
  $('#emptyTitle').textContent = q ? 'Nothing matches' : inTrash ? 'Trash is empty' : 'No notes yet';
  $('#emptyText').innerHTML = q
    ? `No note contains “${esc(search.value.trim())}”.`
    : inTrash ? 'Deleted notes show up here.'
    : 'Hit <b>New</b> or press <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>N</kbd> anywhere.';
  $('#count').textContent = inTrash
    ? (trash.length === 1 ? '1 deleted note' : `${trash.length} deleted notes`)
    : (notes.length === 1 ? '1 note' : `${notes.length} notes`);
  $('#trashToggle').textContent = inTrash ? 'Back to notes' : trash.length ? `Trash (${trash.length})` : 'Trash';
  $('#emptyTrash').hidden = !(inTrash && trash.length);
  $('#front').hidden = inTrash;
}

list.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  if (e.target.closest('.del-note')) return api.remove(id);
  if (e.target.closest('.restore')) return api.restore(id);
  if (e.target.closest('.purge')) return api.purge(id);
  if (!inTrash) api.open(id);
});

// ---------- controls ----------
search.addEventListener('input', render);
$('#clear').addEventListener('click', (e) => { e.preventDefault(); search.value = ''; render(); search.focus(); });
$('#new').addEventListener('click', () => api.create());
$('#front').addEventListener('click', () => api.bringToFront());
$('#trashToggle').addEventListener('click', () => { inTrash = !inTrash; render(); });
$('#emptyTrash').addEventListener('click', () => api.emptyTrash());
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); api.create(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); search.focus(); search.select(); }
  if (e.key === 'Escape' && search.value) { search.value = ''; render(); }
});
setInterval(() => { if (!document.hidden) render(); }, 60000);
