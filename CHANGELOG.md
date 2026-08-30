# Changelog

## v1.0.1 — 2026-08-30

- **Fixed: the whole app could flicker when two clients were open.** Folder anchors are synced, but each client computes them from its own sidebar, and two clients can see different row sets or a different order. Each side then "corrected" the other's anchors on every reload, and every save reloads the plugin on every client: an endless config ping-pong that showed as sidebar and app-wide flicker until the plugin was toggled off. Re-anchoring now leaves anchors alone when they already resolve to exactly where the header stands; only a local drop, or a header standing somewhere its anchors do not resolve to, writes new ones.

## v1.0.0 — 2026-08-13

First public release.

- **Folders in the sidebar.** Foldable, renameable headers with their own icon, grouping the collections beneath them. A folder is a position rather than a container: it owns the run of rows under it, down to the next folder.
- **Folders in the Pinned section too.** A folder belongs to one section and groups either collections or pinned items; nothing about it ever reaches across the section boundary.
- **Reordering stays Thymer's own.** The plugin ships no drag code for collections or pins: you file a row into a folder by dragging it there exactly as you always have, and no collection, page or setting is ever moved by the plugin itself.
- **Folding that survives a drag.** Folded rows collapse to zero height instead of being hidden, so a folded folder stays a valid drop target rather than becoming a dead zone.
- **The collapsed rail mirrors the fold state.** An open folder is a hairline above its icons; a folded one becomes a single icon with a hover flyout listing its contents, with its own filter box. Same code path on the phone icon strip.
- **A filter inside each folder.** The magnifier on a folder header narrows that folder in place as you type, which is the point at which a large folder stops being browsable.
- **A folders manager.** One modal listing every folder, grouped by section in sidebar order, with arrows, rename, icon picker and delete. Positions move by arithmetic here, so the result is the same every time.
- **197 icons**, all verified to exist in Thymer's icon set, with search.
- Folder definitions sync through the plugin's configuration and are mirrored to `localStorage`; fold state is per device.
