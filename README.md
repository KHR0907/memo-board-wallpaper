# Text Board Wallpaper

A minimal, editable text-board wallpaper for [Wallpaper Engine](https://www.wallpaperengine.io/).
Edit a plain `data.md` (or `data.json`) and the board updates automatically. Sections are free-positioned by drag, and edits round-trip through a sibling browser-based editor.

## Features

- **Live reload**: edit `data.md` or `data.json` in any editor — the wallpaper polls and re-renders within ~1.5s.
- **Drag-to-position**: grab any section header to move it anywhere on screen. Positions are stored per-section and survive renames.
- **Browser editor**: double-click anything to copy the path of `editor.html`; paste into Chrome/Edge to edit (Wallpaper Engine itself doesn't forward keyboard input reliably).
- **Archive (soft-delete)**: hidden sections go to an archive panel and can be restored or permanently deleted.
- **Rotating footer**: lines starting with `>` rotate at a configurable interval.
- **Wallpaper Engine properties**: text size, colors, background image, dim, section width, footer label, etc., all wired through `project.json`.

## Files

| File | Purpose |
|---|---|
| `index.html` | Wallpaper entry point |
| `script.js` | Rendering, drag, polling, overlay state |
| `style.css` | Styling |
| `editor.html` | Standalone browser-based editor |
| `data.md` | Default content file (Markdown) |
| `data.example.md` | Markdown syntax reference |
| `data.example.json` | JSON syntax reference |
| `project.json` | Wallpaper Engine manifest + user properties |

## Markdown syntax

```markdown
# Board title (first # only)

## Section title
- bullet
- bullet

Free-form paragraph text without a leading dash.

> Rotating footer line 1
> Rotating footer line 2
```

See `data.example.md` and `data.example.json` for complete examples.

## Install (Wallpaper Engine)

1. Drop this folder into your Wallpaper Engine `projects/myprojects/` directory.
2. Open Wallpaper Engine → "Open from file" → pick `project.json`.
3. Set it as your wallpaper. Edit `data.md` in any text editor to change content.

## Editing

- **In-app**: double-click any text → the path to `editor.html` is copied to clipboard → paste into Chrome/Edge address bar.
- **External**: open `data.md` (or `data.json`) in any editor and save. Changes are picked up automatically.
- Local edits made through the editor are stored as a localStorage overlay; toggle "내용 초기화" in Wallpaper Engine properties to clear and reload from disk.

## License

MIT — see [LICENSE](LICENSE).
