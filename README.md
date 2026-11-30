# Drift Notes

Sticky notes for Windows that feel smooth and alive. A friendlier replacement for the built-in Sticky Notes app.

## Features

- **Smooth animations**: notes pop in, colors flood across the note, deleted notes fade away.
- **Hide notes on screen edges**: drag a note to any edge of the screen and it tucks away, leaving a thin sliver.
  - Hover the sliver and the note **peeks** out.
  - Click it and it **opens** fully.
  - Click elsewhere and it hides again.
- **Hide button (—)**: sends a note to the nearest edge in one click.
- **7 colors**: Lemon, Peach, Mint, Sky, Lilac, Rose, Graphite.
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
| `Ctrl + N` | New note |
| `Ctrl + H` | Hide note to the screen edge |
| `Ctrl + W` | Close note |
| `Ctrl + D` | Delete note (press twice) |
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
