# Drift Notes

Sticky notes for Windows that feel smooth and alive. A friendlier replacement for the built-in Sticky Notes app.

## Features

- **Light, quick motion**: buttons, toolbar and palette ease in; nothing animates when it doesn't need to. Respects Windows' *reduce motion* setting.
- **Edge stacks**: drag a note to any screen edge and it tucks away. Notes on the same edge line up like a fanned stack of cards, each showing its title and colour.
  - Rest the mouse on a card and it **peeks** out.
  - Click it and it **opens** fully.
  - Click elsewhere and it tucks back into the stack.
- **Desktop-only edge notes**: unpinned tucked notes show on the desktop and hide while you're in another app. Pinned ones stay over everything. `Ctrl + Alt + E` brings them all up for a moment.
- **Hide button (—)**: sends a note to the nearest side edge in one click.
- **New notes get a random colour**, never the same as the last one.
- **Trash**: deleted notes can be restored from the all-notes window.
- **7 colours**: Lemon, Peach, Mint, Sky, Lilac, Rose, Graphite.
- **Formatting**: bold, italic, underline, strikethrough, bullet lists and checklists.
- **Pin on top**: keep a note above other windows.
- **All notes window**: search through every note and reopen any of them.
- **Lives in the tray**, with an optional *Start with Windows*.
- **Saves automatically**, with nothing to set up.

## Getting started

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/IshanG7240/drift-notes.git
cd drift-notes
npm install
npm start
```

That's it. A welcome note shows you around.

## Shortcuts

| Keys | What it does |
| --- | --- |
| `Ctrl + Alt + N` | New note (works from anywhere) |
| `Ctrl + Alt + S` | Open the all-notes window |
| `Ctrl + Alt + E` | Bring edge-tucked notes above other apps |
| `Ctrl + N` | New note |
| `Ctrl + H` | Hide note to the screen edge |
| `Ctrl + W` | Close note |
| `Ctrl + D` | Delete note (moves it to Trash) |
| `Ctrl + B / I / U` | Bold / italic / underline |
| `Ctrl + Shift + X` | Strikethrough |
| `Ctrl + Shift + L` | Checklist |
| `Ctrl + scroll`, `Ctrl + = / -` | Bigger / smaller text |

**Typing tricks:** start a line with `[]` and a space for a checklist, or `-` and a space for bullets.

## Where are my notes?

Notes are saved on your PC at:

```
%APPDATA%\Drift Notes\notes.json
```

## Project layout

```
src/
  main.js          app window, tray, saving, edge-hiding logic
  preload.js       safe bridge between the windows and the app
  renderer/
    note.*         a single sticky note
    hub.*          the all-notes window
    colors.css     the note color palette
```

Built with [Electron](https://www.electronjs.org/). No other dependencies.

## Troubleshooting

**"An Application Control policy has blocked this file"**: Windows Smart App Control sometimes blocks the Electron runtime the first time it runs. Wait a moment and run `npm start` again.

## License

MIT
