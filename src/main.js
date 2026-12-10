'use strict';
const {
  app, BrowserWindow, ipcMain, screen, globalShortcut,
  nativeTheme, nativeImage, Tray, Menu,
} = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');

// never show Electron's "JavaScript error in main process" dialog; log quietly instead
const quietLog = (e) => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), new Date().toISOString() + ' ' + (e && e.stack || e) + '\n'); } catch { /* ignore */ } };
process.on('uncaughtException', quietLog);
process.on('unhandledRejection', quietLog);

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

  let state = { notes: [], trash: [], hub: null, lastColor: 'lemon' };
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
    if (hubWin && !hubWin.isDestroyed()) hubWin.webContents.send('notes:changed', state.notes, state.trash);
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
  const sizes = new WeakMap();             // the note's intended size, so off-screen moves can't distort it
  const sizeOf = (win) => {
    if (!sizes.has(win)) { const b = win.getBounds(); sizes.set(win, { width: b.width, height: b.height }); }
    return sizes.get(win);
  };
  const pendingFocus = new WeakMap();      // win -> focus when it shows
  const MARGIN = 14;                       // transparent shadow margin around each note window
  const SNAP = 6;                          // how close to an edge counts as "dropped on it"

  const textOf = (html) => (html || '')
    .replace(/<(br|\/div|\/p|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
  const alive = (w) => w && !w.isDestroyed();

  function makeWin(b, pinned) {
    return new BrowserWindow({
      ...b,
      frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, hasShadow: false, skipTaskbar: true,
      alwaysOnTop: !!pinned, show: false, backgroundColor: '#00000000',
      title: 'Drift note', icon,
      webPreferences: { preload: PRELOAD, spellcheck: false },
    });
  }

  // A hidden, already-loaded note window kept in reserve so new notes appear instantly.
  let spare = null, spareReady = false;
  function warmSpare() {
    if (quitting || alive(spare)) return;
    const w = makeWin({ x: -4000, y: -4000, width: NOTE_W, height: NOTE_H }, false);
    spare = w; spareReady = false;
    w.loadFile(path.join(RENDERER, 'note.html'), { query: { spare: '1' } });
    w.webContents.once('did-finish-load', () => { if (spare === w) spareReady = true; });
    w.once('closed', () => { if (spare === w) { spare = null; spareReady = false; } });
  }
  function takeSpare() {
    if (!alive(spare) || !spareReady) return null;
    const w = spare; spare = null; spareReady = false;
    setTimeout(warmSpare, 800);
    return w;
  }

  // each new note gets a random colour, never the same as the one before it
  const NOTE_COLORS = ['lemon', 'peach', 'mint', 'sky', 'lilac', 'rose', 'graphite'];
  function randomColor() {
    const pool = NOTE_COLORS.filter((c) => c !== state.lastSpawnColor);
    return (state.lastSpawnColor = pool[Math.floor(Math.random() * pool.length)]);
  }

  function createNote(nearBounds, html = '') {
    const note = {
      id: crypto.randomUUID(),
      html,
      color: randomColor(),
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

  function clampBounds(b) {
    const wa = screen.getDisplayMatching(b).workArea;
    const x = Math.min(Math.max(b.x, wa.x + 30), wa.x + wa.width - b.width - 30);
    const y = Math.min(Math.max(b.y, wa.y + 30), wa.y + wa.height - b.height - 30);
    return { ...b, x, y };
  }

  function openNote(id, { focus = true } = {}) {
    const n = byId(id);
    if (!n) return;
    let win = wins.get(id);
    if (alive(win)) {
      if (n.tuck) { setMode(id, 'open'); return; }
      win.show(); win.focus();
      return;
    }
    if (!isVisible(n.bounds)) n.bounds = newBounds();
    win = takeSpare();
    const fromSpare = !!win;
    if (fromSpare) { win.setBounds(n.bounds); win.setAlwaysOnTop(!!n.pinned); }
    else win = makeWin(n.bounds, n.pinned);
    wins.set(id, win);
    sizes.set(win, { width: n.bounds.width, height: n.bounds.height });
    pendingFocus.set(win, focus);
    if (fromSpare) win.webContents.send('note:assign', id);
    else win.loadFile(path.join(RENDERER, 'note.html'), { query: { id } });

    win.on('moved', () => checkEdge(id, win));
    let moveTimer;
    const remember = () => {
      clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        const note = byId(id);
        // not mid-slide (intermediate frames); hidden tucked notes still count, their stack moves them while hidden
        if (note && alive(win) && !sliding.has(win) && (win.isVisible() || note.tuck)) { note.bounds = { ...win.getBounds(), ...sizeOf(win) }; save(); }
      }, 250);
    };
    win.on('move', remember);
    win.on('resize', remember);
    win.on('closed', () => {
      wins.delete(id);
      const note = byId(id);
      slots.delete(id); modes.delete(id);
      if (note && !quitting) { note.open = false; save(); broadcast(); }
      if (note?.tuck && !quitting) restackAll(note.tuck);
    });
    if (!n.open) { n.open = true; save(); broadcast(); }
  }

  // ---------- peek: notes dropped on a screen edge hide there ----------
  // modes: 'tuck' (thin sliver showing), 'peek' (hovered, slides out a bit), 'open' (clicked, fully out)
  const SHOW = { tuck: 30 + MARGIN, peek: 200 + MARGIN };
  const sliding = new Map();               // win -> interval
  const modes = new Map();                 // id -> current mode
  const slots = new Map();                 // id -> position along its edge, in the card stack
  const STEP = 64;                         // how much of each card shows in an edge stack

  function slideTo(win, x, y, D = 300) {
    const b0 = win.getBounds(), t0 = Date.now();
    if (!sliding.has(win) && Math.abs(b0.x - x) < 1 && Math.abs(b0.y - y) < 1) return; // already there: don't animate
    clearInterval(sliding.get(win));
    const w0 = sizeOf(win).width, h0 = sizeOf(win).height;
    const h = setInterval(() => {
      if (win.isDestroyed()) return clearInterval(h);
      const p = Math.min(1, (Date.now() - t0) / D);
      const e = p === 1 ? 1 : 1 - Math.pow(2, -10 * p); // ease-out expo
      // pass the size every frame: on fractional DPI, setPosition alone makes Windows drift the size
      const nx = Math.round(b0.x + (x - b0.x) * e), ny = Math.round(b0.y + (y - b0.y) * e);
      win.setBounds({ x: nx, y: ny, width: w0, height: h0 }); // setPosition makes Windows grow transparent windows
      if (p === 1) { clearInterval(h); setTimeout(() => { if (sliding.get(win) === h) sliding.delete(win); }, 80); }
    }, 16);
    sliding.set(win, h);
  }

  function edgePos(win, side, mode, id) {
    const b = { ...win.getBounds(), ...sizeOf(win) };
    const wa = screen.getDisplayMatching(b).workArea;
    const vis = SHOW[mode === 'tuck' ? 'peek' : mode]; // tucked windows park at the peek spot; the card slides inside
    let { x, y } = b;
    const slot = slots.get(id);
    if (slot != null) { if (side === 'left' || side === 'right') y = slot; else x = slot; }
    // keep the note fully on-screen along the edge it hugs
    if (side === 'left' || side === 'right') y = Math.min(Math.max(y, wa.y - MARGIN), wa.y + wa.height - b.height + MARGIN);
    else x = Math.min(Math.max(x, wa.x - MARGIN), wa.x + wa.width - b.width + MARGIN);
    if (side === 'left') x = mode === 'open' ? wa.x - MARGIN : wa.x - b.width + vis;
    if (side === 'right') x = mode === 'open' ? wa.x + wa.width - b.width + MARGIN : wa.x + wa.width - vis;
    if (side === 'top') y = mode === 'open' ? wa.y - MARGIN : wa.y - b.height + vis;
    if (side === 'bottom') y = mode === 'open' ? wa.y + wa.height - b.height + MARGIN : wa.y + wa.height - vis;
    return { x, y };
  }

  // A covered window still gets forwarded mousemoves (Electron's hook ignores occlusion), so a tucked card can
  // "see" the cursor while it is really over a peeking/open card lying on top of it. Refuse those peeks.
  function peekBlocked(id) {
    const c = screen.getCursorScreenPoint(), me = byId(id);
    for (const [oid, w] of wins) {
      if (oid === id || !alive(w) || !w.isVisible()) continue;
      const o = byId(oid);
      if (!o || (me?.pinned && !o.pinned)) continue; // a pinned card sits above unpinned windows
      const above = o.tuck ? modes.get(oid) === 'peek' || modes.get(oid) === 'open' : w.isFocused();
      if (!above) continue;
      const b = w.getBounds(), s = sizeOf(w);
      if (c.x >= b.x + MARGIN && c.x < b.x + s.width - MARGIN && c.y >= b.y + MARGIN && c.y < b.y + s.height - MARGIN) return true;
    }
    return false;
  }

  // The renderer applies hover modes itself (no round trip before the card moves); main always echoes its own
  // authoritative mode back, so the two can never stay out of step.
  function setMode(id, mode) {
    const n = byId(id), win = wins.get(id);
    if (!alive(win)) return;
    if (!n || !n.tuck) return win.webContents.send('note:mode', null, null);
    const prev = modes.get(id);
    if (mode === 'peek' && (prev === 'open' || peekBlocked(id))) return win.webContents.send('note:mode', n.tuck, prev || 'tuck');
    win.webContents.send('note:mode', n.tuck, mode);
    if (mode === prev && mode !== 'open' && slots.has(id)) return; // nothing to move
    modes.set(id, mode);
    // tucked notes stay behind other apps unless pinned; Ctrl+Alt+E raises them
    if (win.isAlwaysOnTop() !== !!n.pinned) win.setAlwaysOnTop(!!n.pinned);
    if (mode === 'tuck') {
      applyVisibility(n);
      const display = screen.getDisplayMatching(win.getBounds());
      if (!slots.has(id)) return stackEdge(n.tuck, display); // new to the stack: lay the whole stack out again
      const p = edgePos(win, n.tuck, 'tuck', id);              // back from a peek: just settle into its slot
      slideTo(win, p.x, p.y, 380);
      return orderStack(groupOf(n.tuck, display));
    }
    win.moveTop();
    const { x, y } = edgePos(win, n.tuck, mode, id);
    slideTo(win, x, y, mode === 'peek' ? 260 : 380);
    if (mode === 'open') { win.setIgnoreMouseEvents(false); win.show(); win.focus(); }
  }

  // the tucked notes on one edge of one display, in stack order
  function groupOf(side, display) {
    const vert = side === 'left' || side === 'right';
    return state.notes
      .filter((m) => m.tuck === side && alive(wins.get(m.id)) && screen.getDisplayMatching(wins.get(m.id).getBounds()).id === display.id)
      .map((m) => { const win = wins.get(m.id), b = win.getBounds(); return { id: m.id, win, pinned: !!m.pinned, at: slots.get(m.id) ?? (vert ? b.y : b.x) }; })
      .sort((a, b) => a.at - b.at);
  }
  // later cards lie on top, ordered among themselves without jumping above other apps; peeking/open ones stay on top
  function orderStack(group) {
    const prev = {};
    for (const g of group) {
      if ((modes.get(g.id) || 'tuck') !== 'tuck') continue;
      const p = prev[g.pinned]; // never chain across pinned/unpinned: that would change a window's topmost band
      if (p) try { g.win.moveAbove(p.win.getMediaSourceId()); } catch { /* ignore */ }
      prev[g.pinned] = g;
    }
    for (const g of group) if (modes.get(g.id) === 'peek' || modes.get(g.id) === 'open') g.win.moveTop();
  }
  function restackAll(side) { for (const d of screen.getAllDisplays()) stackEdge(side, d); }

  // tucked notes sharing an edge line up like a fanned stack of cards, centred on that edge
  function stackEdge(side, display) {
    if (!side || !display) return;
    const vert = side === 'left' || side === 'right';
    const group = groupOf(side, display);
    if (!group.length) return;
    const wa = display.workArea;
    const len = (g) => (vert ? sizeOf(g.win).height : sizeOf(g.win).width);
    const lo = (vert ? wa.y : wa.x) - MARGIN, room = (vert ? wa.height : wa.width) + 2 * MARGIN;
    const last = len(group[group.length - 1]);
    const step = group.length > 1 ? Math.min(STEP, (room - last) / (group.length - 1)) : 0;
    const total = step * (group.length - 1) + last;
    const start = lo + Math.max(0, (room - total) / 2);
    group.forEach((g, i) => {
      const pos = Math.round(start + i * step);
      slots.set(g.id, pos);
      const m = modes.get(g.id) || 'tuck';
      // the pull-tab sits in the middle of the strip this card shows
      const strip = i < group.length - 1 ? step : len(g) - 2 * MARGIN;
      const tab = i < group.length - 1 ? MARGIN + strip / 2 : len(g) / 2;
      g.win.webContents.send('note:tab', Math.round(tab), Math.round(strip));
      if (m === 'tuck') { const p = edgePos(g.win, side, 'tuck', g.id); slideTo(g.win, p.x, p.y, 380); }
    });
    orderStack(group);
  }

  // ---------- unpinned tucked notes live on the desktop only ----------
  // While another app is in front they hide; pinned ones always show.
  let onDesktop = true, raised = false, raiseTimer;
  const edgeVisible = (n) => n.pinned || onDesktop || raised || modes.get(n.id) !== 'tuck';
  function applyVisibility(m) {
    const w = wins.get(m.id);
    if (!m.tuck || !alive(w)) return;
    if (edgeVisible(m)) { if (!w.isVisible()) w.showInactive(); } else if (w.isVisible()) w.hide();
  }
  function applyEdgeVisibility() {
    state.notes.filter((m) => m.tuck && alive(wins.get(m.id)))
      .sort((a, b) => (slots.get(a.id) ?? 0) - (slots.get(b.id) ?? 0))
      .forEach(applyVisibility);
  }
  function setDesktop(on) {
    if (on === onDesktop && !raised) return;
    onDesktop = on; raised = false; clearTimeout(raiseTimer);
    // another app came forward: unpinned cards caught mid-peek go back (and hide) instead of hanging out
    if (!on) state.notes.forEach((m) => { if (m.tuck && !m.pinned && modes.get(m.id) === 'peek') setMode(m.id, 'tuck'); });
    applyEdgeVisibility();
  }

  // Ctrl+Alt+E: show every edge stack above the current app for a little while
  function raiseEdges() {
    raised = true;
    applyEdgeVisibility();
    state.notes.filter((m) => m.tuck && alive(wins.get(m.id)))
      .sort((a, b) => (slots.get(a.id) ?? 0) - (slots.get(b.id) ?? 0))
      .forEach((m) => wins.get(m.id).moveTop());
    clearTimeout(raiseTimer);
    raiseTimer = setTimeout(() => { raised = false; applyEdgeVisibility(); }, 10000);
  }

  // A tiny PowerShell helper reports which window is in front (Electron can't see other apps).
  const FG_SCRIPT = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Threading;
public static class DriftFg {
  public delegate void Cb(IntPtr h, uint e, IntPtr w, int o, int c, uint t, uint ms);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint a, uint b, IntPtr m, Cb cb, uint p, uint t, uint f);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr h; public uint m; public IntPtr w; public IntPtr l; public uint t; public int x; public int y; }
  static Cb keep;
  static void Report(IntPtr w) {
    if (w == IntPtr.Zero) return;
    var sb = new StringBuilder(256); GetClassName(w, sb, 256);
    uint pid; GetWindowThreadProcessId(w, out pid);
    Console.WriteLine(pid + " " + sb); Console.Out.Flush();
  }
  public static void Run(int parent) {
    new Thread(() => { while (true) { Thread.Sleep(2000); try { System.Diagnostics.Process.GetProcessById(parent); } catch { Environment.Exit(0); } } }) { IsBackground = true }.Start();
    keep = (h, e, w, o, c, t, ms) => Report(w);
    SetWinEventHook(3, 3, IntPtr.Zero, keep, 0, 0, 0);
    Report(GetForegroundWindow());
    MSG m; while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
  }
}
'@
[DriftFg]::Run(${process.pid})
`;
  // shell surfaces that don't count as "an app in front": taskbar, Start, Alt+Tab, tray overflow
  const SHELL = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland',
    'XamlExplorerHostIslandWindow', 'Windows.UI.Core.CoreWindow', 'MultitaskingViewFrame', 'ForegroundStaging', 'TaskListThumbnailWnd']);
  let fgProc = null, fgDelay = 5000;
  function watchForeground() {
    if (process.platform !== 'win32' || quitting) return;
    const enc = Buffer.from(FG_SCRIPT, 'utf16le').toString('base64');
    const started = Date.now();
    fgProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    let buf = '';
    fgProc.stdout.on('data', (d) => {
      buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop();
      for (const line of lines) {
        const sp = line.indexOf(' '); if (sp < 0) continue;
        const pid = +line.slice(0, sp), cls = line.slice(sp + 1).trim();
        if (pid === process.pid || SHELL.has(cls)) continue; // our own windows or the shell: keep things as they are
        setDesktop(cls === 'Progman' || cls === 'WorkerW');
      }
    });
    fgProc.on('error', quietLog);
    // back off if the helper keeps dying at once: respawning PowerShell every 5s forever is a constant CPU cost
    fgProc.on('exit', () => {
      fgProc = null;
      fgDelay = Date.now() - started > 60000 ? 5000 : Math.min(fgDelay * 2, 5 * 60000);
      if (!quitting) setTimeout(watchForeground, fgDelay);
    });
  }

  // "minimise": whisk the note off to the nearest side edge, where it waits as a sliver
  function hideNote(id) {
    const n = byId(id), win = wins.get(id);
    if (!n || !alive(win)) return;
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
    const b = { ...win.getBounds(), ...sizeOf(win) };
    const display = screen.getDisplayMatching(b), wa = display.workArea;
    const L = b.x + MARGIN, R = b.x + b.width - MARGIN, T = b.y + MARGIN, B = b.y + b.height - MARGIN;
    const touches = { left: L <= wa.x + SNAP, right: R >= wa.x + wa.width - SNAP, top: T <= wa.y + SNAP, bottom: B >= wa.y + wa.height - SNAP };
    // a note in a corner stays on the edge it already hugs instead of hopping to the other one
    const side = n.tuck && touches[n.tuck] ? n.tuck : ['left', 'right', 'top', 'bottom'].find((s) => touches[s]) || null;
    if (side) {
      const old = n.tuck;
      n.tuck = side;
      slots.delete(id); // take its place in the stack from where it was dropped
      setMode(id, 'tuck');
      if (old && old !== side) restackAll(old);
      // it may have come from the same edge of another display: close that gap too
      for (const d of screen.getAllDisplays()) if (d.id !== display.id) stackEdge(side, d);
    } else if (n.tuck) {
      const old = n.tuck;
      n.tuck = null;
      modes.delete(id); slots.delete(id);
      restackAll(old);
      win.setAlwaysOnTop(!!n.pinned);
      win.webContents.send('note:mode', null, null);
    }
    save();
  }

  function deleteNote(id) {
    const i = state.notes.findIndex((n) => n.id === id);
    if (i < 0) return;
    const [note] = state.notes.splice(i, 1);
    if (textOf(note.html)) { // empty notes are just thrown away
      state.trash.unshift({ ...note, open: false, tuck: null, deletedAt: Date.now() });
    }
    const win = wins.get(id);
    const where = alive(win) && note.tuck ? screen.getDisplayMatching(win.getBounds()) : null;
    wins.delete(id); slots.delete(id); modes.delete(id);
    if (alive(win)) win.destroy();
    if (where) stackEdge(note.tuck, where);
    save(); broadcast();
  }

  function bringAllToFront() {
    for (const [id, w] of wins) {
      if (!alive(w)) continue;
      w.showInactive(); w.moveTop();
      if (byId(id)?.tuck) { setMode(id, 'peek'); setTimeout(() => modes.get(id) === 'peek' && setMode(id, 'tuck'), 2200); }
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
      webPreferences: { preload: PRELOAD, spellcheck: false },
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
      { label: 'Show edge notes', accelerator: 'Ctrl+Alt+E', click: raiseEdges },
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
  ipcMain.handle('trash:list', () => state.trash);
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
  ipcMain.on('note:ready', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!alive(win)) return;
    const focus = pendingFocus.get(win) !== false;
    const id = [...wins].find(([, w]) => w === win)?.[0];
    // a tucked note joins its stack right away (no flash over other apps, no late tuck under the cursor);
    // opened from the hub it slides fully out instead of showing focused while tucked
    if (id && byId(id)?.tuck) { modes.delete(id); return setMode(id, focus ? 'open' : 'tuck'); }
    if (!focus) { win.showInactive(); win.moveTop(); } else { win.show(); win.focus(); }
  });
  ipcMain.on('note:create', (_, fromId) => createNote(fromId ? byId(fromId)?.bounds : null));
  ipcMain.on('note:open', (_, id) => openNote(id));
  ipcMain.on('note:close', (_, id) => {
    const w = wins.get(id);
    if (alive(w)) w.close();
  });
  ipcMain.on('note:delete', (_, id) => deleteNote(id));
  ipcMain.on('note:pin', (_, id, on) => {
    const n = byId(id);
    if (!n) return;
    n.pinned = !!on;
    wins.get(id)?.setAlwaysOnTop(n.pinned);
    applyEdgeVisibility();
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
  // the transparent part of a tucked window lets clicks through to whatever is behind it
  ipcMain.on('win:ignore', (e, on) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (alive(w)) w.setIgnoreMouseEvents(!!on, { forward: true });
  });
  ipcMain.on('note:hide', (_, id) => hideNote(id));
  ipcMain.on('trash:restore', (_, id) => {
    const i = state.trash.findIndex((n) => n.id === id);
    if (i < 0) return;
    const [n] = state.trash.splice(i, 1);
    delete n.deletedAt;
    state.notes.unshift(n);
    save(); broadcast();
  });
  ipcMain.on('trash:purge', (_, id) => {
    state.trash = state.trash.filter((n) => n.id !== id);
    save(); broadcast();
  });
  ipcMain.on('trash:empty', () => { state.trash = []; save(); broadcast(); });
  ipcMain.on('hub:show', showHub);
  ipcMain.on('notes:front', bringAllToFront);

  // ---------- lifecycle ----------
  if (process.env.DRIFT_DEBUG) {
    const logFile = process.env.DRIFT_DEBUG;
    const log = (...a) => fs.appendFileSync(logFile, process.uptime().toFixed(2) + 's ' + a.join(' ') + '\n');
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
  app.on('will-quit', () => { globalShortcut.unregisterAll(); try { fgProc?.kill(); } catch { /* ignore */ } });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    icon = makeIcon(64);
    load();
    if (!Array.isArray(state.trash)) state.trash = [];
    state.notes.forEach((n) => { if (n.tuck === true) { n.tuck = 'right'; n.open = true; } }); // from the old dock bar

    try {
      globalShortcut.register('Control+Alt+N', () => createNote());
      globalShortcut.register('Control+Alt+S', showHub);
      globalShortcut.register('Control+Alt+E', raiseEdges);
    } catch { /* shortcut taken by another app */ }

    if (state.notes.length === 0 && state.trash.length === 0) {
      createNote(null, WELCOME);
    } else {
      state.notes.filter((n) => n.open).forEach((n) => openNote(n.id, { focus: false }));
    }

    if (!state.shortcutsAdded) { // one-time reference note listing the keyboard shortcuts
      state.shortcutsAdded = true;
      createNote(null, SHORTCUTS);
    }

    tray = new Tray(makeIcon(32, 2));
    tray.setToolTip('Drift Notes');
    tray.on('click', showHub);
    buildTrayMenu();

    nativeTheme.on('updated', () => {
      if (alive(hubWin)) hubWin.setTitleBarOverlay(overlay());
    });

    setTimeout(warmSpare, 1500); // after the visible notes are up
    watchForeground();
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

const SHORTCUTS =
  '<div><b>Drift shortcuts</b></div><div><br></div>' +
  '<div><b>Anywhere</b></div>' +
  '<ul><li>Ctrl+Alt+N: new note</li><li>Ctrl+Alt+S: all notes window</li><li>Ctrl+Alt+E: show edge notes over the current app</li></ul>' +
  '<div><b>In a note</b></div>' +
  '<ul><li>Ctrl+N: new note</li><li>Ctrl+H: hide to the screen edge</li><li>Ctrl+W: close note</li>' +
  '<li>Ctrl+D: delete (goes to Trash)</li><li>Ctrl+B / I / U: bold, italic, underline</li>' +
  '<li>Ctrl+Shift+X: strikethrough</li><li>Ctrl+Shift+L: checklist</li>' +
  '<li>Ctrl+scroll or Ctrl+ = / -: text size (Ctrl+0 resets)</li></ul>' +
  '<div><b>Typing tricks</b></div>' +
  '<ul><li>[] then space: checklist</li><li>- then space: bullets</li></ul>' +
  '<div><b>Hidden notes</b></div>' +
  '<ul><li>Drag a note to a screen edge and it tucks into a stack. Rest the mouse on it to peek, click to open.</li>' +
  '<li>Unpinned tucked notes show on the desktop only; pinned ones stay over every app.</li></ul>';
