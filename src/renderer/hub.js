'use strict';
const $ = (s) => document.querySelector(s);
const list = $('#list'), search = $('#search'), empty = $('#empty');
let notes = [], firstPaint = true;

const ICON = {
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>',
};

api.list().then((n) => { notes = n; render(); });
api.onChanged((n) => { notes = n; render(); });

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
function makeCard(id) {
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.id = id;
  el.innerHTML = `<div class="meta"></div><div class="title"></div><div class="body"></div>
    <button class="del" title="Delete">${ICON.trash}<span>Delete</span></button>`;
  el.addEventListener('click', () => api.open(id));
  const del = el.querySelector('.del');
  let t;
  del.addEventListener('click', (e) => {
    e.stopPropagation();
    if (del.classList.contains('confirm')) return api.remove(id);
    del.classList.add('confirm');
    clearTimeout(t);
    t = setTimeout(() => del.classList.remove('confirm'), 2600);
  });
  el.addEventListener('mouseleave', () => del.classList.remove('confirm'));
  el.addEventListener('animationend', () => el.classList.remove('entering'));
  return el;
}

function fill(el, n, text, q) {
  el.dataset.color = n.color;
  const [first = '', ...rest] = text.split('\n');
  const title = el.querySelector('.title');
  title.classList.toggle('dim', !first);
  title.innerHTML = first ? highlight(first, q) : 'Empty note';
  el.querySelector('.body').innerHTML = highlight(rest.join('\n').trim(), q);
  el.querySelector('.meta').innerHTML =
    (n.open ? '<span class="live" title="Open on desktop"></span>' : '') +
    `<span class="time">${ago(n.updatedAt)}</span>` +
    (n.pinned ? `<span class="badge">${ICON.pin}On top</span>` : '');
}

function render() {
  const q = search.value.trim().toLowerCase();
  $('.search').classList.toggle('has', !!q);
  const items = [...notes]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((n) => ({ n, text: toText(n.html) }))
    .filter(({ text }) => !q || text.toLowerCase().includes(q));

  // FLIP: remember where everything was
  const before = new Map();
  const current = new Map();
  list.querySelectorAll('.card:not(.leaving)').forEach((el) => {
    before.set(el.dataset.id, el.getBoundingClientRect());
    current.set(el.dataset.id, el);
  });

  const keep = new Set(items.map(({ n }) => n.id));
  const gridBox = list.getBoundingClientRect();
  current.forEach((el, id) => {
    if (keep.has(id)) return;
    const r = before.get(id);
    Object.assign(el.style, { left: r.left - gridBox.left + 'px', top: r.top - gridBox.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  });

  items.forEach(({ n, text }, i) => {
    let el = current.get(n.id);
    if (!el) {
      el = makeCard(n.id);
      el.classList.add('entering');
      el.style.animationDelay = firstPaint ? Math.min(i, 12) * 45 + 'ms' : '0ms';
    }
    fill(el, n, text, q);
    list.append(el);
  });
  list.querySelectorAll('.card.leaving').forEach((el) => list.append(el));

  // FLIP: glide survivors to their new spots
  list.querySelectorAll('.card:not(.leaving):not(.entering)').forEach((el) => {
    const b = before.get(el.dataset.id);
    if (!b) return;
    const a = el.getBoundingClientRect();
    const dx = b.left - a.left, dy = b.top - a.top;
    if (dx || dy) {
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.05)' });
    }
  });

  empty.hidden = items.length > 0;
  $('#emptyTitle').textContent = q ? 'Nothing matches' : 'No notes yet';
  $('#emptyText').innerHTML = q
    ? `No note contains “${esc(search.value.trim())}”.`
    : 'Hit <b>New</b> or press <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>N</kbd> anywhere.';
  $('#count').textContent = notes.length === 1 ? '1 note' : `${notes.length} notes`;
  firstPaint = false;
}

// ---------- controls ----------
search.addEventListener('input', render);
$('#clear').addEventListener('click', (e) => { e.preventDefault(); search.value = ''; render(); search.focus(); });
$('#new').addEventListener('click', () => api.create());
$('#front').addEventListener('click', () => api.bringToFront());
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); api.create(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); search.focus(); search.select(); }
  if (e.key === 'Escape' && search.value) { search.value = ''; render(); }
});
setInterval(() => list.querySelectorAll('.card:not(.leaving)').forEach((el) => {
  const n = notes.find((x) => x.id === el.dataset.id);
  const t = el.querySelector('.time');
  if (n && t) t.textContent = ago(n.updatedAt);
}), 30000);
