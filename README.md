# Dumb Folders

Dumb Folders is a [Thymer](https://thymer.com) plugin that groups your sidebar under foldable folders. Give each folder a name and an icon, fold away the ones you're not using, and keep dragging things around exactly as you do today.

Past a dozen collections the sidebar stops being scannable, and the collapsed icon rail turns into a wall of glyphs. Folders fix both: in the expanded sidebar they're headers with a fold chevron, and in the rail a folded folder shrinks to a single icon whose contents appear in a flyout on hover.

It works in the **Collections** list and in the **Pinned** section, independently.

![Dumb Folders in the sidebar](Assets/demo.gif)

## Why "dumb"

Because a folder here is a **position, not a container**. It owns the run of rows beneath it, down to the next folder, and it deliberately knows nothing about what's inside it.

That's the whole design. Thymer keeps one flat order per section, and there is no folder API, so any grouping that pretended to be a container would have to move your collections around behind your back to maintain the illusion. This plugin never does that. Moving a folder changes which rows fall under it and moves nothing else. Deleting a folder removes the grouping and leaves every collection, page and setting untouched.

## How to use

- **Make a folder.** Click the folder button in the **Collections** or **Pinned** heading (next to Thymer's own "+"), right-click any collection or pin and choose **New Folder Above / Below**, or run **Dumb Folders: New Collections Folder** / **New Pins Folder** from the Command Palette. The name goes straight into edit mode.
- **Fill it.** A folder owns everything beneath it, down to the next folder. Drag collections or pins with Thymer's normal drag-to-reorder to move them in, out, and between folders.
- **Fold it.** Click the header. Fold state is remembered per device.
- **Search inside it.** Hover the header for a magnifier: it filters that folder's contents as you type. Enter opens the first match, Escape closes.
- **Rename it.** Double-click the name, or use the header's ••• menu.
- **Give it an icon.** ••• menu → **Change Icon**, then pick from 197 icons or type to search them.
- **Move it.** Drag the header, or use the arrows in the manager. Only the folder moves.
- **Delete it.** ••• menu → **Delete Folder** (right-click the header for the same menu). This removes the grouping only. Everything stays exactly where it is in the sidebar and simply joins whatever folder is above it, or becomes ungrouped if there isn't one.

### The folders manager

**Dumb Folders: Manage Folders** in the Command Palette, or a folder's ••• menu → **Manage Folders…**, opens a modal listing every folder grouped by section, in sidebar order.

![The folders manager](Assets/manager.png)

Each row has up/down arrows, rename, an icon picker (click the folder's icon) and delete. The arrows are the reliable way to position a folder: each press moves it one step, and nothing is inferred from where you happen to be pointing.

### Collapsed sidebar and mobile

The rail mirrors the fold state, so there's nothing extra to learn:

- An **open** folder is a hairline above its icons.
- A **folded** folder is a single folder icon. Hover it for a flyout listing its contents; click an entry to open it, or click the icon to unfold it back into the rail. The flyout has its own magnifier that filters the list; while you're typing it stays open even if the pointer wanders off.

On a phone this is the same code path: Thymer's phone sidebar is the icon strip plus a slide-over overlay, which are the collapsed and expanded cases. Reordering by dragging is desktop-only in Thymer itself (its sortable listens for mouse events only), and this plugin doesn't change that.

## Installation

1. In Thymer, open the Command Palette (`Cmd+P` / `Ctrl+P`), run **Plugins**, and click **Create Plugin** under Global Plugins.
2. In the plugin's dialog, go to the code editor (click **Edit as Code** if you see the settings view).
3. In the **Custom Code** tab, replace the contents with [`plugin.js`](plugin.js).
4. In the **Configuration** tab, replace the contents with [`plugin.json`](plugin.json).
5. Click **Save**.

Don't enable Hot Reload — it's a development feature and can leave the plugin in a state where saved data stops persisting.

## How it works

Thymer has no folder API, and each sidebar section is one flat list, so folders are injected DOM built around how the app already behaves:

- **Reordering stays Thymer's.** The app runs its own sortable over collection and pin rows and writes an "insert after this row" move op. Grouping rows leaves it working untouched, and the saved order always converges on what you see. The plugin ships no drag code for collections or pins at all.
- **Membership is position**, the only model consistent with one flat order per section. The row under a header belongs to that folder, so filing something is just dragging it there.
- **A folder belongs to one section.** Its anchors, folds, drags and moves only ever see that section's rows, so Collections and Pinned can't interfere with each other.
- **Folding uses `height: 0`, never `display: none`**, so folded rows keep their place in the layout and a folded folder stays a valid drop target instead of a dead zone.
- **Only visible positions are drop targets.** A folded folder's rows are all stacked on one pixel, so the gaps between them are excluded; otherwise a folder dropped "just below" a folded one could land inside it and silently take its contents.
- **Headers are pinned while you drag.** For the duration of a drag each header is held between the rows either side of it, so nothing but the dragged row moves and the preview always matches the drop.
- **Anchors survive drags.** A folder remembers the row above it *and* the one below it. If one of them is the row you just dragged, the other decides where the header sits. When a row is dropped into the gap a header occupies (the one genuinely ambiguous case), the side is settled by where you pointed, judged against the header's position at the moment you released.
- **Headers are re-asserted from a `MutationObserver`.** The sidebar rebuilds itself with `innerHTML = ""` whenever its item list changes; the observer's callback runs before the next paint, so headers reappear in the same frame with no flash.

## Performance

Measured in the running app, per DOM mutation:

| Event | Cost |
| --- | --- |
| Anything outside the sidebar (typing, panels, sync) | ~0.02 ms, one containment check |
| A change to the sidebar list | ~0.03 ms, a full re-render |

A frame at 60fps is 16.7 ms, so both are noise. The plugin also enforces a hard ceiling of 120 re-renders per second: past it, it backs off and coalesces to one render per frame. That ceiling exists because an early build had a placement bug where two headers at the same position swapped on every render and fed the observer forever, pinning the renderer at 100% CPU. The bug is long fixed; the ceiling stays, so no bug of that shape can make the app unusable.

## Storage

Folder definitions live in the plugin's own configuration, so they sync with your workspace, and are mirrored to `localStorage` with a revision stamp because pushing plugin code can roll the configuration back to an older snapshot. Fold state is `localStorage` only: saving configuration reloads the whole plugin, which is far too heavy for a fold toggle.

## License

MIT
