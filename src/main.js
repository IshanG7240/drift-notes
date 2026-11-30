'use strict';
const {
  app, BrowserWindow, ipcMain, screen, globalShortcut,
  nativeTheme, nativeImage, Tray, Menu,
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  run();
}

function run() {
  const DATA = path.join(app.getPath('userData'), 'notes.json');
  const PRELOAD = path.join(__dirname, 'preload.js');
  const RENDERER = path.join(__dirname, 'renderer');
  const NOTE_W = 328, NOTE_H = 348; // includes 14px transparent margin for the shadow
  const startHidden = process.argv.includes('--hidden');

  let state = { notes: [], hub: null, lastColor: 'lemon' };
  let hubWin = null, tray = null, quitting = false, icon = null;
  const wins = new Map(); // note id -> BrowserWindow
  const byId = (id) => state.notes.find((n) => n.id === id);

  // ---------- persistence ----------
  function load() {
    try { state = { ...state, ...JSON.parse(fs.readFileSync(DATA, 'utf8')) }; } catch { /* first run */ }
  }
  let saveTimer;
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
  function saveNow() {
    clearTimeout(saveTimer);
    try {
      fs.mkdirSync(path.dirname(DATA), { recursive: true });
      fs.writeFileSync(DATA + '.tmp', JSON.stringify(state, null, 2));
      fs.renameSync(DATA + '.tmp', DATA);
    } catch (e) { console.error('save failed', e); }
  }
  function broadcast() {
    if (hubWin && !hubWin.isDestroyed()) hubWin.webContents.send('notes:changed', state.notes);
  }

  // ---------- geometry ----------
  function isVisible(b) {
    if (!b) return false;
    return screen.getAllDisplays().some(({ workArea: w }) => {
      const ix = Math.min(b.x + b.width, w.x + w.width) - Math.max(b.x, w.x);
      const iy = Math.min(b.y + b.height, w.y + w.height) - Math.max(b.y, w.y);
      return ix > 20 && iy > 20;
    });
  }
  function newBounds(near) {
    const { workArea: wa } = screen.getDisplayNearestPoint(near || screen.getCursorScreenPoint());
    let x, y;
    if (near) { x = near.x + 32; y = near.y + 32; }
    else {
      const k = state.notes.filter((n) => n.open).length % 8;
      x = wa.x + wa.width - NOTE_W - 48 - k * 28;
      y = wa.y + 48 + k * 28;
    }
    x = Math.min(Math.max(x, wa.x), wa.x + wa.width - NOTE_W);
    y = Math.min(Math.max(y, wa.y), wa.y + wa.height - NOTE_H);
    return { x, y, width: NOTE_W, height: NOTE_H };
  }

  // ---------- icon (drawn in code, no asset files) ----------
  function makeIcon(px, scaleFactor = 1) {
    const buf = Buffer.alloc(px * px * 4);
    const S = 4, m = px * 0.06, rad = px * 0.24, l = m, t = m, r = px - m, b = px - m;
    const inBox = (x, y) => {
      if (x < l || x > r || y < t || y > b) return false;
      const cx = Math.min(Math.max(x, l + rad), r - rad);
      const cy = Math.min(Math.max(y, t + rad), b - rad);
      return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
    };
    const th = px * 0.075;
    const inLine = (x, y) => [0.37, 0.53, 0.69].some((ly, i) =>
      Math.abs(y - px * ly) < th / 2 && x > px * 0.27 && x < px * (i === 2 ? 0.56 : 0.73));
    for (let py = 0; py < px; py++) {
      for (let pxl = 0; pxl < px; pxl++) {
        let R = 0, G = 0, B = 0, A = 0;
        for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
          const x = pxl + (sx + 0.5) / S, y = py + (sy + 0.5) / S;
          if (!inBox(x, y)) continue;
          const [cr, cg, cb] = inLine(x, y) ? [120, 88, 0] : [255, 210, 64];
          R += cr; G += cg; B += cb; A += 255;
        }
        const n = S * S, i = (py * px + pxl) * 4;
        buf[i] = B / n; buf[i + 1] = G / n; buf[i + 2] = R / n; buf[i + 3] = A / n; // premultiplied BGRA
      }
    }
    return nativeImage.createFromBitmap(buf, { width: px, height: px, scaleFactor });
  }

  // ---------- notes ----------
  function createNote(nearBounds) {
    const note = {
      id: crypto.randomUUID(),
      html: '',
      color: state.lastColor || 'lemon',
      fontSize: 15,
      pinned: false,
      open: true,
      bounds: newBounds(nearBounds),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.notes.unshift(note);
    save(); broadcast();
    openNote(note.id);
    return note;
  }

  function openNote(id, { focus = true } = {}) {
    const n = byId(id);
    if (!n) return;
    const existing = wins.get(id);
    if (existing && !existing.isDestroyed()) {
      if (n.tuck) { setMode(id, 'open'); return; }
      existing.show(); existing.focus();
      existing.webContents.send('note:flash');
      return;
    }
    if (!isVisible(n.bounds)) n.bounds = newBounds();
    const win = new BrowserWindow({
      ...n.bounds,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: !!n.pinned,
      show: false,
      backgroundColor: '#00000000',
      title: 'Drift note',
      icon,
      webPreferences: { preload: PRELOAD, spellcheck: true },
    });
    wins.set(id, win);
    sizes.set(win, { width: n.bounds.width, height: n.bounds.height });
    win.loadFile(path.join(RENDERER, 'note.html'), { query: { id } });
    win.once('ready-to-show', () => { if (focus) win.show(); else { win.showInactive(); win.moveTop(); } });

    win.webContents.once('did-finish-load', () => { if (n.tuck) setTimeout(() => setMode(id, 'tuck'), 350); });
    win.on('moved', () => checkEdge(id, win));

    let moveTimer;
    const remember = () => {
      clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        const note = byId(id);
        if (note && !win.isDestroyed()) { note.bounds = { ...win.getBounds(), ...sizeOf(win) }; save(); }
      }, 250);
    };
    win.on('move', remember);
    win.on('resize', remember);
    win.on('closed', () => {
      wins.delete(id);
      const note = byId(id);
      if (note && !quitting) { note.open = false; save(); broadcast(); }
    });
    if (!n.open) { n.open = true; save(); broadcast(); }
  }

  // ---------- peek: notes dropped on a screen edge hide there ----------
  // modes: 'tuck' (thin sliver showing), 'peek' (hovered, slides out a bit), 'open' (clicked, fully out)
  const MARGIN = 14;                       // transparent shadow margin around each note window
  const SHOW = { tuck: 22 + MARGIN, peek: 96 + MARGIN };
  const SNAP = 6;                          // how close to an edge counts as "dropped on it"
  const sliding = new Map();               // win -> interval
  const tuckedAt = new Map();              // id -> timestamp
  const modes = new Map();                 // id -> current mode

  // the note's intended size, remembered so off-screen moves can't distort it
  const sizes = new WeakMap();
  function sizeOf(win) {
    if (!sizes.has(win)) { const b = win.getBounds(); sizes.set(win, { width: b.width, height: b.height }); }
    return sizes.get(win);
  }

  function slideTo(win, x, y, D = 300) {
    clearInterval(sliding.get(win));
    const b0 = win.getBounds(), t0 = Date.now();
    const w0 = sizeOf(win).width, h0 = sizeOf(win).height;
    const h = setInterval(() => {
      if (win.isDestroyed()) return clearInterval(h);
      const p = Math.min(1, (Date.now() - t0) / D);
      const e = p === 1 ? 1 : 1 - Math.pow(2, -10 * p); // ease-out expo
      // pass the size every frame: on fractional DPI, setPosition alone makes Windows drift the size
      win.setBounds({ x: Math.round(b0.x + (x - b0.x) * e), y: Math.round(b0.y + (y - b0.y) * e), width: w0, height: h0 });
      if (p === 1) { clearInterval(h); setTimeout(() => sliding.delete(win), 80); }
    }, 8);
    sliding.set(win, h);
  }

  function edgePos(win, side, mode) {
    const b = { ...win.getBounds(), ...sizeOf(win) };
    const wa = screen.getDisplayMatching(b).workArea;
    const vis = SHOW[mode];
    let { x, y } = b;
    // keep the note fully on-screen along the edge it hugs
    if (side === 'left' || side === 'right') y = Math.min(Math.max(y, wa.y - MARGIN), wa.y + wa.height - b.height + MARGIN);
    else x = Math.min(Math.max(x, wa.x - MARGIN), wa.x + wa.width - b.width + MARGIN);
    if (side === 'left') x = mode === 'open' ? wa.x - MARGIN : wa.x - b.width + vis;
    if (side === 'right') x = mode === 'open' ? wa.x + wa.width - b.width + MARGIN : wa.x + wa.width - vis;
    if (side === 'top') y = mode === 'open' ? wa.y - MARGIN : wa.y - b.height + vis;
    if (side === 'bottom') y = mode === 'open' ? wa.y + wa.height - b.height + MARGIN : wa.y + wa.height - vis;
    return { x, y };
  }

  function setMode(id, mode) {
    const n = byId(id), win = wins.get(id);
    if (!n || !n.tuck || !win || win.isDestroyed()) return;
    if (mode === 'peek' && Date.now() - (tuckedAt.get(id) || 0) < 650) return; // cursor still on it right after tucking
    if (mode === 'peek' && modes.get(id) === 'open') return;
    modes.set(id, mode);
    win.setAlwaysOnTop(true, 'floating'); // edge notes float above everything so you can always reach them
    if (mode === 'tuck') tuckedAt.set(id, Date.now());
    win.webContents.send('note:mode', n.tuck, mode);
    const { x, y } = edgePos(win, n.tuck, mode);
    slideTo(win, x, y, mode === 'peek' ? 260 : 380);
    if (mode === 'open') { win.show(); win.focus(); }
  }

  // "minimise": whisk the note off to the nearest side edge, where it waits as a sliver
  function hideNote(id) {
    const n = byId(id), win = wins.get(id);
    if (!n || !win || win.isDestroyed()) return;
    if (!n.tuck) {
      const b = { ...win.getBounds(), ...sizeOf(win) };
      const wa = screen.getDisplayMatching(b).workArea;
      const cx = b.x + b.width / 2;
      n.tuck = cx < wa.x + wa.width / 2 ? 'left' : 'right';
    }
    setMode(id, 'tuck');
    save();
  }

  function checkEdge(id, win) {
    if (sliding.has(win)) return;
    const n = byId(id);
    if (!n) return;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const L = b.x + MARGIN, R = b.x + b.width - MARGIN, T = b.y + MARGIN, B = b.y + b.height - MARGIN;
    const side = L <= wa.x + SNAP ? 'left'
      : R >= wa.x + wa.width - SNAP ? 'right'
      : T <= wa.y + SNAP ? 'top'
      : B >= wa.y + wa.height - SNAP ? 'bottom' : null;
    if (side) {
      n.tuck = side;
      setMode(id, 'tuck');
    } else if (n.tuck) {
      n.tuck = null;
      modes.delete(id);
      win.setAlwaysOnTop(!!n.pinned);
      win.webContents.send('note:mode', null, null);
    }
    save();
  }

  function deleteNote(id, sender) {
    const i = state.notes.findIndex((n) => n.id === id);
    if (i < 0) return;
    state.notes.splice(i, 1);
    save(); broadcast();
    const win = wins.get(id);
    if (!win || win.isDestroyed()) return;
    if (sender && BrowserWindow.fromWebContents(sender) === win) { win.destroy(); return; }
    win.webContents.send('note:bye'); // let it play the delete animation
    setTimeout(() => !win.isDestroyed() && win.destroy(), 420);
  }

  function bringAllToFront() {
    for (const [id, w] of wins) {
      if (w.isDestroyed()) continue;
      w.showInactive(); w.moveTop();
      if (byId(id)?.tuck) { tuckedAt.delete(id); setMode(id, 'peek'); setTimeout(() => modes.get(id) === 'peek' && setMode(id, 'tuck'), 2200); }
    }
  }

  // ---------- hub (all notes list) ----------
  const overlay = () => ({
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#f2f2f5' : '#1b1b1f',
    height: 44,
  });

  function showHub() {
    if (hubWin && !hubWin.isDestroyed()) {
      if (hubWin.isMinimized()) hubWin.restore();
      hubWin.show(); hubWin.focus();
      return;
    }
    const saved = state.hub && isVisible(state.hub) ? state.hub : { width: 420, height: 620 };
    hubWin = new BrowserWindow({
      ...saved,
      minWidth: 320,
      minHeight: 380,
      title: 'Drift Notes',
      icon,
      show: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: overlay(),
      backgroundMaterial: 'mica',
      backgroundColor: '#00000000',
      webPreferences: { preload: PRELOAD },
    });
    hubWin.loadFile(path.join(RENDERER, 'hub.html'));
    hubWin.once('ready-to-show', () => hubWin.show());
    const remember = () => { if (!hubWin.isDestroyed()) { state.hub = hubWin.getNormalBounds(); save(); } };
    hubWin.on('moved', remember);
    hubWin.on('resized', remember);
    hubWin.on('close', (e) => {
      if (!quitting) { e.preventDefault(); hubWin.hide(); }
    });
  }

  // ---------- tray ----------
  function buildTrayMenu() {
    const login = app.getLoginItemSettings({ path: process.execPath, args: loginArgs() });
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'New note', accelerator: 'Ctrl+Alt+N', click: () => createNote() },
      { label: 'All notes', accelerator: 'Ctrl+Alt+S', click: showHub },
      { label: 'Bring notes to front', click: bringAllToFront },
      { type: 'separator' },
      {
        label: 'Start with Windows', type: 'checkbox', checked: login.openAtLogin,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked, path: process.execPath, args: loginArgs() });
        },
      },
      { type: 'separator' },
      { label: 'Quit Drift', click: () => app.quit() },
    ]));
  }
  // When run unpackaged (`electron .`) the exe needs the app path as an argument.
  const loginArgs = () => (app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden']);

  // ---------- IPC ----------
  ipcMain.handle('notes:list', () => state.notes);
  ipcMain.handle('note:get', (_, id) => byId(id) || null);
  ipcMain.on('note:update', (_, id, patch) => {
    const n = byId(id);
    if (!n || !patch) return;
    let changed = false;
    for (const k of ['html', 'color', 'fontSize']) {
      if (k in patch && patch[k] !== n[k]) { n[k] = patch[k]; changed = true; }
    }
    if (!changed) return;
    if ('html' in patch) n.updatedAt = Date.now();
    if (patch.color) state.lastColor = patch.color;
    save(); broadcast();
  });
  ipcMain.on('note:create', (_, fromId) => createNote(fromId ? byId(fromId)?.bounds : null));
  ipcMain.on('note:open', (_, id) => openNote(id));
  ipcMain.on('note:close', (_, id) => {
    const w = wins.get(id);
    if (w && !w.isDestroyed()) w.close();
  });
  ipcMain.on('note:delete', (e, id) => deleteNote(id, e.sender));
  ipcMain.on('note:pin', (_, id, on) => {
    const n = byId(id);
    if (!n) return;
    n.pinned = !!on;
    if (!n.tuck) wins.get(id)?.setAlwaysOnTop(n.pinned);
    save(); broadcast();
  });
  ipcMain.on('win:resize', (e, w, h) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    const b = win.getBounds();
    const size = { width: Math.max(250, Math.round(w)), height: Math.max(210, Math.round(h)) };
    sizes.set(win, size);
    win.setBounds({ x: b.x, y: b.y, ...size });
  });
  ipcMain.on('note:mode', (_, id, mode) => setMode(id, mode));
  ipcMain.on('note:hide', (_, id) => hideNote(id));
  ipcMain.on('hub:show', showHub);
  ipcMain.on('notes:front', bringAllToFront);

  // ---------- lifecycle ----------
  if (process.env.DRIFT_DEBUG) {
    const logFile = process.env.DRIFT_DEBUG;
    const log = (...a) => fs.appendFileSync(logFile, a.join(' ') + '\n');
    log('--- start', new Date().toISOString());
    process.on('uncaughtException', (e) => log('main error', e.stack));
    app.on('web-contents-created', (_, wc) => {
      wc.on('console-message', (ev) => log('console', ev.level, ev.message, ev.sourceId + ':' + ev.lineNumber));
      wc.on('preload-error', (_e, p, err) => log('preload error', p, err.stack));
      wc.on('render-process-gone', (_e, d) => log('renderer gone', JSON.stringify(d)));
      wc.on('did-fail-load', (_e, code, desc, url) => log('fail load', code, desc, url));
      wc.on('did-finish-load', () => log('loaded', wc.getURL()));
    });
  }

  app.setAppUserModelId('com.drift.notes');
  app.on('second-instance', showHub);
  app.on('before-quit', () => { quitting = true; saveNow(); });
  app.on('window-all-closed', () => { /* stay alive in the tray */ });
  app.on('will-quit', () => globalShortcut.unregisterAll());

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    icon = makeIcon(64);
    load();

    if (state.notes.length === 0) {
      const n = createNote();
      n.html = WELCOME;
      save();
    } else {
      state.notes.filter((n) => n.open).forEach((n) => openNote(n.id, { focus: false }));
    }

    tray = new Tray(makeIcon(32, 2));
    tray.setToolTip('Drift Notes');
    tray.on('click', showHub);
    buildTrayMenu();

    try {
      globalShortcut.register('Control+Alt+N', () => createNote());
      globalShortcut.register('Control+Alt+S', showHub);
    } catch { /* shortcut taken by another app */ }

    nativeTheme.on('updated', () => {
      if (hubWin && !hubWin.isDestroyed()) hubWin.setTitleBarOverlay(overlay());
    });

    if (!startHidden) showHub();
  });
}

const WELCOME =
  '<div><b>Welcome to Drift ✨</b></div>' +
  '<div>Sticky notes that actually feel nice.</div><div><br></div>' +
  '<ul class="checklist">' +
  '<li data-checked="true">Drag me around by the top bar</li>' +
  '<li data-checked="false">Tap the drop icon to change my color</li>' +
  '<li data-checked="false">Pin me to keep me on top</li>' +
  '<li data-checked="false">Type [] then space for a checklist</li>' +
  '<li data-checked="false">Ctrl+Alt+N makes a note from anywhere</li>' +
  '</ul>';
