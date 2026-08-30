/**
 * Dumb Folders — group the collections in your sidebar under foldable,
 * renameable folders.
 *
 * Thymer's sidebar is one flat list of collections. Past a dozen or so it
 * stops being scannable, and the collapsed icon rail turns into a wall of
 * glyphs. This plugin adds folder headers to that list: each folder owns the
 * run of collections beneath it, folds away, can be renamed and given an icon,
 * and mirrors its fold state in the collapsed rail (folded folders become a
 * single icon with a flyout).
 *
 * How it works, and why it's built this way:
 *
 *  - There is no folder API. Collection rows are flat siblings
 *    (`div.sidebar-item.sidebar-item-collection[data-guid]`) inside
 *    `.sidebar--icons`, so folders are injected DOM.
 *
 *  - Reordering stays Thymer's. The app runs a mouse sortable over
 *    `.sidebar-item-collection`, keyed by `data-guid`, that picks its drop
 *    target by geometry (`querySelectorAll` over the whole sidebar, nearest
 *    row centre above the pointer) and writes an "insert after this guid"
 *    move op. Because it is geometry-driven and depth-agnostic, indenting and
 *    grouping rows leaves native drag-to-reorder working untouched, and the
 *    persisted order always converges on what you see. This plugin therefore
 *    ships ZERO drag code for collections.
 *
 *  - Membership is position. A collection belongs to the folder whose header
 *    is above it. That is the only model consistent with Thymer's single flat
 *    order, and it means dragging a collection under a header files it there
 *    with no bookkeeping.
 *
 *  - Folding uses `height: 0; overflow: hidden`, never `display: none`, so
 *    folded rows keep their geometry stacked at the header. A folded folder
 *    stays a valid drop target instead of becoming a dead zone.
 *
 *  - `_refresh()` in the sidebar does `innerHTML = ""` and rebuilds whenever
 *    the item list changes, so headers are re-asserted synchronously from a
 *    MutationObserver (callbacks drain before paint, so there is no flash).
 *
 *  - Anchoring survives drags. A folder remembers the collection above it and
 *    the collection below it. When one of them is the row you just dragged,
 *    the other one wins, so the header stays where you left it instead of
 *    travelling with the row.
 *
 * Storage: folder definitions live in the plugin's own config (synced across
 * devices) mirrored to localStorage with a revision stamp, because pushing
 * plugin code can roll the config back. Fold state is localStorage only —
 * saveConfiguration() reloads the plugin, which is far too heavy for a toggle.
 *
 * No `export` keyword — this is pasted straight into Thymer's plugin store.
 */

const CSS = `
/* ── Folder header ───────────────────────────────────────────────────────
   Matches Thymer's own section headings ("Collections", "Tags") in weight and
   colour so it reads as part of the app, with a folder icon and a fold
   chevron of its own. */
.sbf-hdr {
	display: flex; align-items: center; gap: 6px;
	padding: 5px; margin: 8px 0 1px; border-radius: 3px;
	font-size: var(--text-size-small, 13.3px); font-weight: 700;
	color: var(--sidebar-heading-color, inherit);
	opacity: .62; cursor: pointer; user-select: none;
	position: relative;
}
/* The top margin separates one folder's run from the next folder. Directly
   under a section heading there is nothing to separate from, and it left the
   first folder sitting lower than a plain row in the same position. */
.sidebar--icons .sidebar-item-heading + .sbf-hdr,
.sidebar--icons .sidebar-item-divider + .sbf-hdr { margin-top: 0; }
.sbf-hdr:hover { opacity: .9; background: color-mix(in srgb, currentColor 8%, transparent); }
.sbf-hdr .sbf-chev { font-size: 12px; opacity: .8; transition: transform 90ms ease-out; flex: 0 0 auto; }
.sbf-hdr.sbf-open .sbf-chev { transform: rotate(90deg); }
.sbf-hdr .sbf-icon { font-size: 15px; flex: 0 0 auto; }
.sbf-hdr .sbf-name {
	flex: 1 1 auto; min-width: 0;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sbf-hdr .sbf-menu,
.sbf-hdr .sbf-find { flex: 0 0 auto; opacity: 0; font-size: 14px; padding: 0 1px; border-radius: 3px; }
.sbf-hdr .sbf-find { font-size: 13px; }
.sbf-hdr:hover .sbf-find { opacity: .75; }
.sbf-hdr .sbf-find:hover,
.sbf-hdr.sbf-searching .sbf-find { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-hdr:hover .sbf-menu { opacity: .75; }
.sbf-hdr .sbf-menu:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-hdr .sbf-input {
	flex: 1 1 auto; min-width: 0; font: inherit; color: inherit;
	background: color-mix(in srgb, currentColor 12%, transparent);
	border: 0; border-radius: 3px; padding: 1px 4px; outline: none;
}
.sbf-hdr.sbf-empty .sbf-name { font-style: italic; opacity: .8; }

/* Members: a small indent, and the fold. Zero height rather than display:none
   keeps the row in flow so Thymer's sortable can still resolve a drop here. */
.sidebar--icons .sbf-member { padding-left: 13px !important; }
.sidebar--icons .sbf-in.sbf-hidden {
	height: 0 !important; min-height: 0 !important;
	margin-top: 0 !important; margin-bottom: 0 !important;
	padding-top: 0 !important; padding-bottom: 0 !important;
	overflow: hidden !important; opacity: 0 !important;
	pointer-events: none !important; border: 0 !important;
}

/* ── Collapsed rail (also the phone icon strip) ──────────────────────────
   The rail mirrors the fold state: an open folder is a hairline above its
   icons, a folded folder is a single folder icon with a flyout. */
.sidebar-collapsed .sbf-hdr {
	justify-content: center; gap: 0; margin: 6px 6px 2px; padding: 0;
	opacity: .8;
}
.sidebar-collapsed .sbf-hdr .sbf-name,
.sidebar-collapsed .sbf-hdr .sbf-find,
.sidebar-collapsed .sbf-hdr .sbf-menu,
.sidebar-collapsed .sbf-hdr .sbf-chev,
.sidebar-collapsed .sbf-hdr .sbf-input { display: none; }
.sidebar-collapsed .sbf-hdr.sbf-open {
	height: 1px; border-radius: 0; margin: 9px 14px 6px;
	background: color-mix(in srgb, currentColor 20%, transparent);
}
.sidebar-collapsed .sbf-hdr.sbf-open .sbf-icon { display: none; }
.sidebar-collapsed .sbf-hdr.sbf-open:hover { background: color-mix(in srgb, currentColor 34%, transparent); }
.sidebar-collapsed .sbf-hdr.sbf-folded {
	height: 32px; border-radius: 8px;
	background: color-mix(in srgb, currentColor 8%, transparent);
}
.sidebar-collapsed .sbf-hdr.sbf-folded .sbf-icon { font-size: 17px; }
.sidebar-collapsed .sbf-hdr.sbf-folded.sbf-lit,
.sidebar-collapsed .sbf-hdr.sbf-folded:hover {
	background: color-mix(in srgb, currentColor 17%, transparent); opacity: 1;
}
.sidebar-collapsed .sbf-member { padding-left: 5px !important; }

/* Thymer's own "Show more..." row, restyled to read as one of these folders
   (it is, in spirit: the folder of collections hidden from the sidebar). */
.sidebar--icons .sbf-more { font-weight: 700; opacity: .62; gap: 6px; margin-top: 8px; }
.sidebar--icons .sbf-more:hover { opacity: .9; }
.sidebar--icons .sbf-more .sidebar-item-icon { width: auto; font-size: 12px; opacity: .8; }
.sidebar--icons .sbf-more .sidebar-item-icon .ti { font-size: 12px; }
.sidebar--icons .sbf-more .sbf-more-ico { font-size: 15px; flex: 0 0 auto; }
.sidebar-collapsed .sbf-more .sbf-more-ico { display: none; }

/* ── Floating surfaces: flyout, menu, icon picker ────────────────────────
   Command-palette surface and typography, so they read as first-party. */
.sbf-pop {
	position: fixed; z-index: 99999;
	min-width: 190px; max-width: 280px; padding: 5px;
	background: var(--cmdpal-bg-color, var(--app-bg, #26262b));
	color: var(--cmdpal-fg-color, var(--text-color, #ddd));
	font-family: var(--font-mono, inherit);
	font-size: var(--text-size-small, .8125rem);
	border: 1px solid rgba(127,127,127,.4);
	border-radius: var(--radius-larger, 6px);
	box-shadow: 0 16px 48px rgba(0,0,0,.5);
	max-height: calc(100dvh - 16px); overflow-y: auto;
}
.sbf-pop .sbf-pop-head { display: flex; align-items: center; gap: 4px; }
.sbf-pop .sbf-pop-title {
	font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase;
	opacity: .5; padding: 4px 8px 5px; flex: 1 1 auto;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sbf-pop .sbf-pop-find {
	flex: 0 0 auto; font-size: 13px; opacity: .5; cursor: pointer;
	padding: 4px; margin: 0 3px 2px 0; border-radius: var(--radius-normal, 4px);
}
.sbf-pop .sbf-pop-find:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-pop .sbf-pop-input {
	width: 100%; font: inherit; color: inherit; box-sizing: border-box;
	background: color-mix(in srgb, currentColor 12%, transparent);
	border: 0; border-radius: var(--radius-normal, 4px); padding: 5px 8px; margin-bottom: 4px; outline: none;
}
.sbf-pop .sbf-row.sbf-off { display: none; }
.sbf-pop .sbf-row {
	display: flex; align-items: center; gap: 9px;
	padding: 6px 8px; border-radius: var(--radius-normal, 4px); cursor: pointer;
	white-space: nowrap; overflow: hidden;
}
.sbf-pop .sbf-row:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.sbf-pop .sbf-row.sbf-here { background: color-mix(in srgb, currentColor 8%, transparent); }
.sbf-pop .sbf-row .ti { font-size: 15px; opacity: .85; flex: 0 0 auto; }
.sbf-pop .sbf-row span:last-child { overflow: hidden; text-overflow: ellipsis; }
.sbf-pop .sbf-sep { height: 1px; margin: 4px 6px; background: color-mix(in srgb, currentColor 16%, transparent); }
.sbf-pop.sbf-icons { min-width: 268px; max-width: 300px; }
.sbf-pop .sbf-icon-grid {
	display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px;
	max-height: 240px; overflow-y: auto;
}
.sbf-pop .sbf-icon-none { opacity: .5; padding: 8px; text-align: center; }
.sbf-pop.sbf-icons .sbf-ic {
	display: flex; align-items: center; justify-content: center;
	width: 28px; height: 28px; border-radius: var(--radius-normal, 4px); cursor: pointer; font-size: 16px;
}
.sbf-pop.sbf-icons .sbf-ic:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-pop.sbf-icons .sbf-ic.sbf-here { background: color-mix(in srgb, currentColor 22%, transparent); }

/* ── Folders manager ─────────────────────────────────────────────────────
   A modal, not a panel: you're adjusting something that lives in the sidebar
   you're already looking at, so navigating away from your work to do it is the
   wrong shape. Positions change by arithmetic here, never by dragging.
   Radii and type sizes come from Thymer's own tokens so the surface matches
   the command palette: --radius-larger on the box (same as ⌘K's dialog),
   --radius-normal on everything inside it, --text-size-* for the scale. */
.sbf-back {
	position: fixed; inset: 0; z-index: 99998;
	background: rgba(0, 0, 0, .38);
	display: flex; align-items: center; justify-content: center;
	padding: 24px;
}
.sbf-panel {
	position: relative; z-index: 99999;
	width: min(560px, 100%); max-height: min(720px, calc(100dvh - 48px));
	overflow-y: auto;
	padding: 22px 24px 26px; border-radius: var(--radius-larger, 6px);
	background: var(--cmdpal-bg-color, var(--app-bg, #26262b));
	border: 1px solid rgba(127,127,127,.4);
	box-shadow: 0 24px 64px rgba(0,0,0,.5);
	font-size: var(--text-size-normal, .9375rem);
	color: var(--cmdpal-fg-color, var(--text-color, inherit));
}
.sbf-panel .sbf-p-close {
	position: absolute; top: 14px; right: 14px;
	display: flex; align-items: center; justify-content: center;
	width: 28px; height: 28px; border: 0; border-radius: var(--radius-normal, 4px);
	background: transparent; color: inherit; opacity: .5; cursor: pointer; font-size: 15px;
}
.sbf-panel .sbf-p-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-panel h1 {
	font-size: var(--text-size-large, 1.0625rem); font-weight: 700; margin: 0 0 10px;
}
.sbf-panel .sbf-p-sub {
	opacity: .6; margin: 0 0 22px;
	font-size: var(--text-size-smaller, .8125rem); line-height: 1.5;
}
.sbf-panel .sbf-p-empty {
	opacity: .6; padding: 18px; text-align: center;
	border: 1px dashed color-mix(in srgb, currentColor 22%, transparent);
	border-radius: var(--radius-larger, 6px); margin-bottom: 16px;
}
.sbf-panel .sbf-p-list { display: flex; flex-direction: column; gap: 4px; margin-bottom: 18px; }
.sbf-panel .sbf-p-row {
	display: flex; align-items: center; gap: 10px;
	padding: 8px 10px; border-radius: var(--radius-normal, 4px);
	border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
	background: color-mix(in srgb, currentColor 4%, transparent);
}
.sbf-panel .sbf-p-row:hover {
	background: color-mix(in srgb, currentColor 8%, transparent);
	border-color: color-mix(in srgb, currentColor 20%, transparent);
}
.sbf-panel .sbf-p-row.is-editing { border-color: color-mix(in srgb, var(--ed-button-primary-bg, #4caea1) 60%, transparent); }
.sbf-panel .sbf-p-name {
	flex: 1 1 auto; min-width: 0; font-weight: 600;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sbf-panel .sbf-p-name input {
	width: 100%; font: inherit; font-weight: 600; color: inherit;
	background: color-mix(in srgb, currentColor 12%, transparent);
	border: 0; border-radius: var(--radius-normal, 4px); padding: 3px 7px; outline: none;
}
.sbf-panel .sbf-p-where { opacity: .5; font-size: var(--text-size-xsmall, .75rem); white-space: nowrap; }
.sbf-panel .sbf-p-acts { display: flex; align-items: center; gap: 2px; flex: 0 0 auto; }
.sbf-panel .sbf-p-btn {
	display: flex; align-items: center; justify-content: center;
	width: 28px; height: 28px; border-radius: var(--radius-normal, 4px); cursor: pointer;
	border: 0; background: transparent; color: inherit; font-size: 15px; opacity: .7;
}
.sbf-panel .sbf-p-btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 14%, transparent); opacity: 1; }
.sbf-panel .sbf-p-btn:disabled { opacity: .2; cursor: default; }
.sbf-panel .sbf-p-btn.is-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--enum-red-bg, #d64545) 40%, transparent); }
/* The leading icon IS the icon-picker button: clicking the thing you want to
   change is clearer than a palette glyph that suggested colours. */
.sbf-panel .sbf-p-iconbtn { font-size: 17px; opacity: .85; }
/* Section headings, one per sidebar section, in the sidebar's own idiom:
   a quiet uppercase label with the section's plus on the right. */
.sbf-panel .sbf-p-sec { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; }
.sbf-panel .sbf-p-list + .sbf-p-sec,
.sbf-panel .sbf-p-empty + .sbf-p-sec { margin-top: 4px; }
.sbf-panel .sbf-p-sec-label {
	flex: 1 1 auto;
	font-size: var(--text-size-xsmall, .75rem); font-weight: 700;
	letter-spacing: .06em; text-transform: uppercase; opacity: .5;
}
.sbf-panel .sbf-p-sec-add {
	display: inline-flex; align-items: center; gap: 5px;
	height: 24px; padding: 0 8px; border: 0; border-radius: var(--radius-normal, 4px);
	background: transparent; color: inherit; cursor: pointer;
	font: inherit; font-size: var(--text-size-xsmall, .75rem); font-weight: 600;
	opacity: .6;
}
.sbf-panel .sbf-p-sec-add:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-panel .sbf-p-sec-add .ti { font-size: 13px; }
.sbf-panel .sbf-p-icons {
	display: grid; grid-template-columns: repeat(auto-fill, minmax(30px, 1fr)); gap: 3px;
	max-height: 160px; overflow-y: auto; margin: 8px 0 4px;
	padding: 8px; border-radius: var(--radius-normal, 4px);
	border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
}
.sbf-panel .sbf-p-ic {
	display: flex; align-items: center; justify-content: center;
	height: 30px; border-radius: var(--radius-normal, 4px); cursor: pointer; font-size: 16px;
}
.sbf-panel .sbf-p-ic:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
.sbf-panel .sbf-p-ic.is-current { background: color-mix(in srgb, currentColor 22%, transparent); }
.sbf-panel .sbf-p-search {
	width: 100%; box-sizing: border-box; font: inherit; color: inherit;
	background: color-mix(in srgb, currentColor 10%, transparent);
	border: 0; border-radius: var(--radius-normal, 4px); padding: 7px 10px; outline: none;
}
.sbf-panel .sbf-p-hint { opacity: .55; font-size: var(--text-size-smaller, .8125rem); margin-top: 18px; line-height: 1.5; }

/* Insertion line while dragging a folder header to a new position. */
.sbf-line {
	position: fixed; z-index: 99998; height: 2px; pointer-events: none;
	background: var(--ed-button-primary-bg, #4caea1); border-radius: 2px;
}
body.sbf-dragging, body.sbf-dragging * { cursor: grabbing !important; }
.sbf-hdr.sbf-lifted { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }

/* "New folder" button in each section heading, next to Thymer's own. Its
   look comes entirely from Thymer's classes (button-normal-hover gives the
   hover pill); this only matches the native inline-flex box. */
.sbf-add { display: inline-flex; align-items: center; }
`;

/* Every name here was checked against Thymer's icon font in the running app:
   281 candidates tested, these are the ones that actually render a glyph
   (ti-folder-open, ti-inbox, ti-building and friends do not exist in the
   bundled subset, so they are not here). */
const ICONS = [
	'ti-folder', 'ti-folders', 'ti-briefcase', 'ti-box', 'ti-archive', 'ti-stack',
	'ti-layers-subtract', 'ti-tag', 'ti-tags', 'ti-star', 'ti-heart', 'ti-home',
	'ti-building-store', 'ti-user', 'ti-users', 'ti-book', 'ti-books', 'ti-bulb',
	'ti-rocket', 'ti-target', 'ti-flag', 'ti-calendar', 'ti-clock', 'ti-checkbox',
	'ti-check', 'ti-bolt', 'ti-flame', 'ti-leaf', 'ti-plant', 'ti-tree',
	'ti-brain', 'ti-tools', 'ti-settings', 'ti-palette', 'ti-camera', 'ti-music',
	'ti-movie', 'ti-note', 'ti-notebook', 'ti-files', 'ti-file', 'ti-mail',
	'ti-message', 'ti-world', 'ti-map', 'ti-compass', 'ti-coin', 'ti-wallet',
	'ti-chart-bar', 'ti-chart-line', 'ti-chart-pie', 'ti-trending-up', 'ti-lock', 'ti-key',
	'ti-shield', 'ti-puzzle', 'ti-atom', 'ti-microscope', 'ti-school', 'ti-run',
	'ti-barbell', 'ti-shopping-cart', 'ti-car', 'ti-plane', 'ti-beach', 'ti-moon',
	'ti-sun', 'ti-cloud', 'ti-circle', 'ti-square', 'ti-bookmark', 'ti-pin',
	'ti-building-bank', 'ti-building-skyscraper', 'ti-cash', 'ti-credit-card', 'ti-receipt', 'ti-calculator',
	'ti-device-laptop', 'ti-device-tv', 'ti-devices', 'ti-database', 'ti-server', 'ti-code',
	'ti-terminal', 'ti-bug', 'ti-cpu', 'ti-wifi', 'ti-plug', 'ti-battery',
	'ti-bell', 'ti-alarm', 'ti-hourglass', 'ti-calendar-event', 'ti-history', 'ti-rotate',
	'ti-refresh', 'ti-repeat', 'ti-activity', 'ti-heartbeat', 'ti-stethoscope', 'ti-pill',
	'ti-vaccine', 'ti-first-aid-kit', 'ti-dna', 'ti-satellite', 'ti-mood-happy', 'ti-user-plus',
	'ti-friends', 'ti-id', 'ti-certificate', 'ti-trophy', 'ti-medal', 'ti-crown',
	'ti-diamond', 'ti-gift', 'ti-cake', 'ti-coffee', 'ti-beer', 'ti-chef-hat',
	'ti-tools-kitchen', 'ti-soup', 'ti-salad', 'ti-meat', 'ti-egg', 'ti-apple',
	'ti-carrot', 'ti-pizza', 'ti-ice-cream', 'ti-candy', 'ti-paw', 'ti-dog',
	'ti-cat', 'ti-fish', 'ti-butterfly', 'ti-flower', 'ti-trees', 'ti-mountain',
	'ti-bike', 'ti-walk', 'ti-shirt', 'ti-hanger', 'ti-basket', 'ti-ticket',
	'ti-headphones', 'ti-microphone', 'ti-player-play', 'ti-photo', 'ti-video', 'ti-brush',
	'ti-pencil', 'ti-eraser', 'ti-ruler', 'ti-scissors', 'ti-paperclip', 'ti-clipboard',
	'ti-clipboard-list', 'ti-list', 'ti-list-numbers', 'ti-layout-grid', 'ti-layout-list', 'ti-table',
	'ti-columns', 'ti-filter', 'ti-sort-ascending', 'ti-search', 'ti-zoom-in', 'ti-eye',
	'ti-eye-off', 'ti-share', 'ti-link', 'ti-external-link', 'ti-download', 'ti-cloud-upload',
	'ti-trash', 'ti-at', 'ti-hash', 'ti-percentage', 'ti-abc', 'ti-quote',
	'ti-blockquote', 'ti-bold', 'ti-italic', 'ti-stack-2', 'ti-lifebuoy', 'ti-anchor',
	'ti-truck', 'ti-bus', 'ti-train', 'ti-parking', 'ti-tent', 'ti-snowflake',
	'ti-droplet', 'ti-sunrise', 'ti-sunset', 'ti-umbrella', 'ti-temperature'
];

const LIST_SEL = '.sidebar--icons';
/* A collection row. Rows we've collapsed carry `sbf-collection` instead of
   Thymer's own class: see _setDroppable. */
const COLL_ROW_SEL = '.sidebar-item-collection[data-guid], .sbf-collection[data-guid]';
/* A pin row in Thymer's Pinned section (above the Collections heading).
   Folders work there too; a folder belongs to ONE section and its anchors,
   gaps and runs only ever see that section's rows. Pin rows are never parked:
   the drop-targeting problem parking solved is fixed upstream by the
   model-based sortable, and zero-height rows can't be grabbed anyway. */
const PIN_ROW_SEL = '.sidebar-item-pin[data-guid]';
/* Any groupable row, for sort tracking and the context menu. Never use this
   to build anchors or gaps — those are per section. */
const ROW_SEL = COLL_ROW_SEL + ', ' + PIN_ROW_SEL;
const NATIVE_ROW_CLASS = 'sidebar-item-collection';
const PARKED_ROW_CLASS = 'sbf-collection';
/* A folder's run ends at anything that is not a collection or one of its
   expanded page rows. */
const STOP_SEL = '.sbf-hdr, .sidebar-item-heading, .sidebar-item-collsheading, .sidebar-item-divider, .sidebar-item-show-hidden-toggle, .sidebar-widget-container';
/* Storage keys, the config key and the sbf- prefixes keep their original
   names on purpose: they hold live folder data and fold state, and renaming
   them would orphan both. Only what the user reads says Dumb Folders. */
const LS_DATA = 'thymer-sidebar-folders-data';
const LS_FOLD = 'thymer-sidebar-folders-fold';
const SAVE_DELAY = 1200;
/* How long a just-completed drop keeps deciding which side of a header the
   dropped row belongs on. Thymer re-renders the sidebar several times while a
   drop settles, and re-anchoring before the last one would freeze the row on
   the wrong side. */
const DROP_WINDOW = 700;
/* Max renders per second before the plugin backs off (see _overBudget). */
const SYNC_BUDGET = 120;

class Plugin extends AppPlugin {
	/* All instance state is declared here, not in onLoad: Thymer can call
	   onUnload() on an instance whose onLoad() never ran. */
	_folders = [];          // [{id, name, icon, prevGuid, nextGuid}] for this workspace
	_byWorkspace = {};      // every workspace's folders, so we never clobber another one
	_rev = 0;
	_fold = {};             // {folderId: true}
	_headers = new Map();   // folderId -> HTMLElement
	_observer = null;
	_syncing = false;
	_rate = 0;
	_rateT0 = 0;
	_coalescing = false;
	_syncQueued = false;
	_missed = false;
	_frozen = null;     // folderId -> guid the header is glued above during a drag
	_ptrY = 0;
	_panelEl = null;
	_panelBack = null;
	_panelEditing = null;
	_panelIcons = null;
	_token = null;
	_dead = false;
	_search = null;      // {id, text} while a folder is being filtered
	_searchInput = null;
	_saveTimer = null;
	_dirty = false;
	_renamingId = null;
	_pop = null;            // open flyout / menu / icon picker
	_popKind = null;
	_popFolderId = null;
	_popTimer = null;
	_popPinned = false;
	_dragId = null;         // folder header being dragged
	_dragLine = null;
	_dragGap = null;
	_dragStart = null;
	_sortGuid = null;       // collection guid Thymer is currently sorting
	_dropGuid = null;       // ...and the one it just dropped, until we re-anchor
	_drop = null;           // {y, mids: Map(folderId -> header midline at drop time)}
	_dropAt = 0;
	_movedWhilePressed = false;
	_commands = [];
	_handlers = [];

	onLoad() {
		/* Only the newest instance may touch the sidebar. Thymer can start a new
		   instance without unloading the old one (a code push, a failed
		   teardown), and two live copies re-insert their own headers on every
		   mutation — the sidebar ends up with everything doubled and both of
		   them fighting over each drag. Any older instance sees a token that
		   isn't its own on its next callback and takes itself apart. */
		this._token = 'sbf-' + Date.now() + '-' + Math.random().toString(36).slice(2);
		window.__sbfActive = this._token;
		this.ui.injectCSS(CSS);
		/* Never inherit anything from a previous instance. Thymer can bring a
		   new instance up without unloading the old one (a code push, a failed
		   teardown), and its leftover headers would sit in the sidebar as
		   duplicates with both copies fighting over every drag. Ours are
		   rebuilt from scratch below, so sweeping all of them is safe. */
		document.body.classList.remove('sbf-dragging');
		document.querySelectorAll('.sbf-hdr, .sbf-line, .sbf-pop, .sbf-back, .sbf-more-ico, .sbf-add').forEach((n) => n.remove());
		document.querySelectorAll('.' + PARKED_ROW_CLASS).forEach((n) => {
			n.classList.remove(PARKED_ROW_CLASS);
			n.classList.add(NATIVE_ROW_CLASS);
		});
		this._loadState();

		/* Mouse events track Thymer's own collection sort; the folder-header
		   drag runs on pointer events so it can capture the pointer and always
		   receive an end event, even outside the window. */
		this._on(document, 'mousedown', (e) => this._onMouseDown(e), true);
		this._on(document, 'mouseup', (e) => this._onMouseUp(e), true);
		this._on(document, 'mousemove', (e) => {
			if (this._sortGuid || this._dropGuid) this._ptrY = e.clientY;
			if (this._dragId && e.buttons === 0) this._cancelDrag();
		}, true);
		this._on(document, 'pointerdown', (e) => this._onPointerDown(e), true);
		this._on(document, 'pointermove', (e) => this._onPointerMove(e), true);
		this._on(document, 'pointerup', (e) => this._onPointerUp(e), true);
		this._on(document, 'pointercancel', () => this._cancelDrag(), true);
		this._on(document, 'lostpointercapture', () => this._cancelDrag(), true);
		this._on(window, 'blur', () => this._cancelDrag(), false);
		this._on(document, 'visibilitychange', () => { if (document.hidden) this._cancelDrag(); }, false);
		this._on(document, 'contextmenu', (e) => this._onContextMenu(e), true);
		this._on(document, 'keydown', (e) => {
			if (e.key !== 'Escape') return;
			if (this._dragId) { this._cancelDrag(); return; }
			if (this._panelEl) {
				/* an open editor inside the modal closes first */
				if (this._panelEditing || this._panelIcons !== null) {
					this._panelEditing = null;
					this._panelIcons = null;
					this._renderPanel();
					return;
				}
				this._closeManager();
				return;
			}
			this._closePop();
		}, true);

		/* The observer has to watch <body> (Thymer replaces the sidebar wholesale
		   on a workspace switch), but the app mutates the DOM constantly while
		   you type. Ignoring batches that don't touch the collection list keeps
		   the cost of that at one Node.contains() per batch. */
		this._observer = new MutationObserver((muts) => this._onMutations(muts));
		if (document.body) this._observer.observe(document.body, { childList: true, subtree: true });

		/* Registration order is presentation order: creation first, then
		   management. Folding lives on the headers themselves. */
		this._commands.push(this.ui.addCommandPaletteCommand({
			label: 'Dumb Folders: New Collections Folder',
			icon: 'ti-folder',
			onSelected: () => this._createFolder(0, true),
		}));
		this._commands.push(this.ui.addCommandPaletteCommand({
			label: 'Dumb Folders: New Pins Folder',
			icon: 'ti-pin',
			onSelected: () => this._createFolder(0, true, 'pins'),
		}));
		this._commands.push(this.ui.addCommandPaletteCommand({
			label: 'Dumb Folders: Manage Folders',
			icon: 'ti-folders',
			onSelected: () => this._openPanel(),
		}));

		this._sync();
	}

	onUnload() {
		this._teardown();
	}

	/** True when a newer instance has taken over; retires this one. */
	_stale() {
		if (this._dead) return true;
		if (window.__sbfActive === this._token) return false;
		this._teardown();
		return true;
	}

	_teardown() {
		if (this._dead) return;
		this._dead = true;
		if (this._observer) { this._observer.disconnect(); this._observer = null; }
		if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
		for (const [node, type, fn, capture] of this._handlers) {
			try { node.removeEventListener(type, fn, capture); } catch { }
		}
		this._handlers = [];
		for (const cmd of this._commands) { try { cmd.remove(); } catch { } }
		this._commands = [];
		this._closePop();
		this._clearDragLine();
		document.body.classList.remove('sbf-dragging');
		this._closeManager();
		for (const el of this._headers.values()) el.remove();
		this._headers.clear();
		document.querySelectorAll('.sbf-add, .sbf-more-ico').forEach((n) => n.remove());
		document.querySelectorAll('.sbf-more').forEach((n) => n.classList.remove('sbf-more'));
		document.querySelectorAll('.' + PARKED_ROW_CLASS).forEach((n) => {
			n.classList.remove(PARKED_ROW_CLASS);
			n.classList.add(NATIVE_ROW_CLASS);
		});
		document.querySelectorAll('.sbf-in, .sbf-member, .sbf-hidden').forEach((n) => {
			n.classList.remove('sbf-in', 'sbf-member', 'sbf-hidden');
			n.removeAttribute('data-sbf-in');
		});
	}

	_onMutations(muts) {
		/* A batch that lands while we are rendering must not be dropped: if that
		   batch was Thymer clearing the list, the headers stay gone until some
		   later mutation happens to arrive, which shows as a flicker. */
		if (this._syncing) { this._missed = true; return; }
		if (this._stale()) return;
		const list = this._list();
		if (!list) return;
		for (const m of muts) {
			const t = m.target;
			if (!(t instanceof Node)) continue;
			if (list.contains(t) || t.contains(list)) { this._sync(); return; }
		}
	}

	_on(node, type, fn, capture = false) {
		node.addEventListener(type, fn, capture);
		this._handlers.push([node, type, fn, capture]);
	}

	/* ── State ─────────────────────────────────────────────────────────── */

	_loadState() {
		let stored = null;
		try {
			const conf = this.getConfiguration() || {};
			stored = (conf.custom && conf.custom.sidebarFolders) || null;
		} catch { }
		let mirror = null;
		try { mirror = JSON.parse(localStorage.getItem(LS_DATA) || 'null'); } catch { }
		/* A code push can roll the plugin config back to an older snapshot, so
		   trust whichever copy is newer. */
		let data = stored;
		if (!data || (mirror && (mirror.rev || 0) > (data.rev || 0))) data = mirror;
		data = data || { rev: 0, workspaces: {} };

		this._rev = data.rev || 0;
		this._byWorkspace = data.workspaces && typeof data.workspaces === 'object' ? data.workspaces : {};
		const ws = this._ws();
		const raw = Array.isArray(this._byWorkspace[ws]) ? this._byWorkspace[ws] : [];
		this._folders = raw.map((f) => this._clean(f)).filter(Boolean);

		try { this._fold = JSON.parse(localStorage.getItem(LS_FOLD) || '{}') || {}; } catch { this._fold = {}; }
	}

	_clean(f) {
		if (!f || typeof f !== 'object' || typeof f.id !== 'string' || !f.id) return null;
		const out = {
			id: f.id,
			name: typeof f.name === 'string' && f.name ? f.name : 'Folder',
			icon: ICONS.indexOf(f.icon) >= 0 ? f.icon : 'ti-folder',
			prevGuid: typeof f.prevGuid === 'string' && f.prevGuid ? f.prevGuid : null,
			nextGuid: typeof f.nextGuid === 'string' && f.nextGuid ? f.nextGuid : null,
			/* Order among folders sharing one position. Two folders can sit in
			   the same gap (an empty one directly above another), and leaving
			   that to array order made a dropped folder land on the wrong side
			   of the one already there. */
			seq: Number.isFinite(Number(f.seq)) ? Number(f.seq) : 0,
		};
		/* Absent on every folder that predates pins support = collections. */
		if (f.sec === 'pins') out.sec = 'pins';
		return out;
	}

	/** Which sidebar section a folder lives in: 'coll' (default) or 'pins'. */
	_secOf(folder) {
		return folder.sec === 'pins' ? 'pins' : 'coll';
	}

	/** The row selector for a folder's section. */
	_secSel(folder) {
		return folder.sec === 'pins' ? PIN_ROW_SEL : COLL_ROW_SEL;
	}

	_ws() {
		try { return this.getWorkspaceGuid() || 'default'; } catch { return 'default'; }
	}

	_touch() {
		if (this._stale()) return;
		this._dirty = true;
		if (!this._panelEditing && this._panelIcons === null) this._renderPanel();
		this._rev = Date.now();
		this._byWorkspace[this._ws()] = this._folders;
		const payload = { rev: this._rev, workspaces: this._byWorkspace };
		try { localStorage.setItem(LS_DATA, JSON.stringify(payload)); } catch { }
		if (this._saveTimer) clearTimeout(this._saveTimer);
		this._saveTimer = setTimeout(() => this._flush(), SAVE_DELAY);
	}

	/* saveConfiguration() reloads the whole plugin, so never flush while the
	   user is mid-gesture — the reload would yank the UI out from under them. */
	async _flush() {
		this._saveTimer = null;
		if (!this._dirty) return;
		/* saveConfiguration() reloads the whole plugin. Mid-carry that tears the
		   instance down between two collection moves: the first one has landed,
		   the rest never happen, and the reloaded instance re-reads anchors from
		   a config written before the move finished — the folder snaps back and
		   leaves one collection behind in the folder above. */
		/* ...and not while the folders manager is open. Saving reloads the
		   plugin, which would retire this instance and take the modal down
		   mid-edit. Nothing is at risk in the meantime: every change is already
		   mirrored to localStorage, and the mirror wins on load. */
		if (this._renamingId || this._dragId || this._pop || this._search || this._panelEl) {
			this._saveTimer = setTimeout(() => this._flush(), SAVE_DELAY);
			return;
		}
		this._dirty = false;
		try {
			const plugins = await this.data.getAllGlobalPlugins();
			const me = (plugins || []).find((p) => p.getGuid() === this.getGuid());
			if (!me) return;
			const conf = me.getConfiguration() || {};
			conf.custom = conf.custom || {};
			conf.custom.sidebarFolders = { rev: this._rev, workspaces: this._byWorkspace };
			await me.saveConfiguration(conf);
		} catch { /* localStorage still holds it; next flush retries */ }
	}

	_saveFold() {
		try { localStorage.setItem(LS_FOLD, JSON.stringify(this._fold)); } catch { }
	}

	/* ── Reading the live sidebar ──────────────────────────────────────── */

	_list() {
		const el = document.querySelector(LIST_SEL);
		return el instanceof HTMLElement ? el : null;
	}

	/** One section's rows in DOM order, top to bottom. */
	_liveRows(list, sel = COLL_ROW_SEL) {
		const out = [];
		for (const node of list.querySelectorAll(sel)) {
			const guid = node.getAttribute('data-guid');
			if (!guid || guid.indexOf('trashed-') === 0) continue;
			out.push({ guid, el: node });
		}
		return out;
	}

	/** Both sections' rows, computed once per pass. */
	_rowsBySec(list) {
		return {
			coll: this._liveRows(list, COLL_ROW_SEL),
			pins: this._liveRows(list, PIN_ROW_SEL),
		};
	}

	_isSorting() {
		return document.body.classList.contains('sorting');
	}

	/**
	 * Gap index for a folder: 0 = above the first collection, n = below the last.
	 * A folder remembers both neighbours; when one of them is the row currently
	 * being dragged, the other one decides, so the header holds its place.
	 * Returns null when neither neighbour is on screen (a dormant folder, e.g.
	 * another workspace's, or one whose collections were trashed).
	 */
	/**
	 * Where a header sits while a collection is being dragged. Recomputing the
	 * anchors mid-drag made headers hop about as the order churned (the shaky,
	 * flickering feel, and drops landing in a different folder than the preview
	 * showed). Instead each header is frozen above the collection it was above
	 * when the drag started — never the dragged row — so the only thing that
	 * moves is the row in your hand.
	 *
	 * The one slot that can't be read off the order is the boundary itself: the
	 * position immediately above a header and the one immediately below it are
	 * the same slot in Thymer's flat list. There the pointer decides, live, so
	 * the preview and the drop always agree.
	 */
	_frozenGap(folder, guids) {
		const pins = this._frozen.get(folder.id);
		if (!pins) return null;
		let gap = -1;
		if (pins.before) gap = guids.indexOf(pins.before);
		if (gap < 0 && pins.after) {
			const i = guids.indexOf(pins.after);
			if (i >= 0) gap = i + 1;
		}
		if (gap < 0) gap = guids.length;
		const moved = this._dropGuid || this._sortGuid;
		if (!moved) return gap;
		const mi = guids.indexOf(moved);
		if (mi < 0 || mi !== gap - 1) return gap;
		/* Once the drop has happened, both sides of the comparison must come
		   from the same moment: the pointer y AND the header midline as they
		   were at mouseup (_drop.mids). The sidebar re-renders several times
		   while a drop settles, and judging the frozen y against the header's
		   LIVE rect flipped the side whenever those renders shifted the header
		   — the row landed in the wrong folder and _reanchor made it stick. */
		let mid = null;
		if (this._drop && this._drop.mids) {
			const m = this._drop.mids.get(folder.id);
			if (m !== null && m !== undefined) mid = m;
		}
		if (mid === null) {
			const header = this._headers.get(folder.id);
			if (!header || !header.parentElement) return gap;
			const r = header.getBoundingClientRect();
			if (!r.height) return gap;
			mid = r.top + r.height / 2;
		}
		const y = this._drop ? this._drop.y : this._ptrY;
		return y > mid ? mi : gap;
	}

	/** Where the stored anchors ALONE put a folder: `_gapOf` without the drag
	 *  freeze and without drop attribution. Used by `_reanchor` to tell a real
	 *  move from another client's representation of the same position. */
	_plainGap(folder, guids) {
		const pi = folder.prevGuid ? guids.indexOf(folder.prevGuid) : -1;
		const ni = folder.nextGuid ? guids.indexOf(folder.nextGuid) : -1;
		if (pi < 0 && ni < 0) return folder.prevGuid || folder.nextGuid ? null : 0;
		if (pi >= 0 && ni < 0) return pi + 1;
		if (pi < 0 && ni >= 0) return ni;
		if (ni === pi + 1) return ni;
		return ni;
	}

	_gapOf(folder, guids) {
		if (this._frozen) {
			const frozen = this._frozenGap(folder, guids);
			if (frozen !== null) return frozen;
		}
		const pi = folder.prevGuid ? guids.indexOf(folder.prevGuid) : -1;
		const ni = folder.nextGuid ? guids.indexOf(folder.nextGuid) : -1;
		if (pi < 0 && ni < 0) return folder.prevGuid || folder.nextGuid ? null : 0;
		if (pi >= 0 && ni < 0) return pi + 1;
		if (pi < 0 && ni >= 0) return ni;
		if (ni === pi + 1) return ni;

		/* Our two neighbours are no longer adjacent, so something moved between
		   them. If it was one of them, the other one decides. */
		const moved = this._dropGuid || this._sortGuid;
		if (moved && moved === folder.prevGuid) return ni;
		if (moved && moved === folder.nextGuid) return pi + 1;

		/* A row was dropped into this very gap, which is the one ambiguous
		   case: the drop lands either side of our header and Thymer's sortable
		   knows nothing about it. Settle it the way the user pointed — above
		   the header keeps the row in the folder above, below joins ours. */
		const mi = moved ? guids.indexOf(moved) : -1;
		if (mi === pi + 1 && ni === mi + 1) {
			const mid = this._drop && this._drop.mids ? this._drop.mids.get(folder.id) : null;
			if (mid !== null && mid !== undefined && this._drop.y < mid) return ni;
			return mi;
		}

		/* Neither neighbour is the row we know about, so collections moved
		   without us: follow the first MEMBER, not the collection above. A
		   folder belongs to its contents — preferring the one above meant that
		   when another folder's collections were carried past this one, this
		   header slid up and adopted them. */
		return ni;
	}

	/* ── Render ────────────────────────────────────────────────────────── */

	/**
	 * Hard ceiling on how often we re-render, whatever the sidebar throws at
	 * us. A render is sub-millisecond, so the budget is generous for real use
	 * (a burst of app renders, a drag) while making it impossible for a bug
	 * like the header-placement loop to spin the CPU: past the budget we back
	 * off for half a second and run once more. Belt and braces on purpose —
	 * a plugin that can wedge the app is worse than a plugin that lags.
	 */
	_overBudget() {
		const now = Date.now();
		if (now - this._rateT0 > 1000) { this._rateT0 = now; this._rate = 0; this._coalescing = false; }
		this._rate += 1;
		if (this._rate > SYNC_BUDGET) this._coalescing = true;
		if (!this._coalescing) return false;
		this._scheduleSync();
		return true;
	}

	/**
	 * Over budget we drop to one render per frame instead of stopping. Stopping
	 * for half a second was wrong: Thymer clears the list with innerHTML on its
	 * own re-render, so a pause means the folder headers are simply GONE until
	 * it ends, which is exactly the flicker you see while dragging.
	 */
	_scheduleSync() {
		if (this._syncQueued) return;
		this._syncQueued = true;
		const run = () => {
			if (!this._syncQueued) return;
			this._syncQueued = false;
			this._doSync();
		};
		requestAnimationFrame(run);
		setTimeout(run, 120);   // rAF is suspended while the window is occluded
	}

	_sync() {
		if (this._syncing) return;
		if (this._stale()) return;
		/* One exception to the render budget: if Thymer has just cleared the
		   list, our headers are gone from the sidebar and deferring the repair
		   to the next frame shows a sidebar with no folders in it. That single
		   frame is visible as a flicker, so a wipe is always repaired at once. */
		const list = this._list();
		const wiped = !!list && this._folders.length > 0 && !list.querySelector('.sbf-hdr');
		if (!wiped && this._overBudget()) return;
		this._doSync();
	}

	_doSync() {
		if (this._syncing) return;
		const list = this._list();
		if (!list) return;
		this._syncing = true;
		try { this._render(list); } catch { } finally { this._syncing = false; }
		if (this._missed) { this._missed = false; this._sync(); }
	}

	_render(list) {
		const rowsBySec = this._rowsBySec(list);
		const guidsBySec = {
			coll: rowsBySec.coll.map((r) => r.guid),
			pins: rowsBySec.pins.map((r) => r.guid),
		};

		/* Drop headers whose folder is gone or dormant. */
		const active = [];
		for (const folder of this._folders) {
			const sec = this._secOf(folder);
			const rows = rowsBySec[sec];
			/* A pins folder with no pin rows on screen has nowhere to render
			   (Thymer's "Show more" cap can also hide its anchors). Dormant,
			   not deleted — it comes back when its pins do. */
			const gap = sec === 'pins' && !rows.length ? null : this._gapOf(folder, guidsBySec[sec]);
			if (gap === null) {
				const stale = this._headers.get(folder.id);
				if (stale) { stale.remove(); this._headers.delete(folder.id); }
				continue;
			}
			active.push({ folder, sec, gap: Math.max(0, Math.min(rows.length, gap)) });
		}
		for (const [id, el] of [...this._headers]) {
			if (!this._folders.some((f) => f.id === id)) { el.remove(); this._headers.delete(id); }
		}
		active.sort((a, b) => a.gap - b.gap);

		/* Place the headers. Several folders can share a gap (an empty folder
		   sits right on top of the next one), so a gap is placed as a GROUP:
		   each header must end up immediately before its successor, and the
		   last one immediately before the row.
		   This has to be expressed as "am I already directly before my
		   successor", never as "is the row directly after me". The latter is
		   only true for the LAST header of a group, so with two headers at one
		   gap the first one moved itself down every pass, the second chained
		   back above it, and each move fed the MutationObserver another render:
		   an unbounded loop that pinned the renderer at 100% CPU. */
		const groups = new Map();
		for (const { folder, sec, gap } of active) {
			const key = sec + ':' + gap;
			if (!groups.has(key)) groups.set(key, { sec, gap, folders: [] });
			groups.get(key).folders.push(folder);
		}
		for (const g of groups.values()) g.folders.sort((a, b) => a.seq - b.seq);
		for (const { sec, gap, folders } of groups.values()) {
			const rows = rowsBySec[sec];
			const headers = folders.map((f) => this._header(f));
			if (gap < rows.length) {
				let after = rows[gap].el;
				for (let i = headers.length - 1; i >= 0; i -= 1) {
					const h = headers[i];
					if (after.previousElementSibling !== h) after.before(h);
					after = h;
				}
			} else if (rows.length) {
				/* Past the last row: skip its expanded page rows so the
				   header lands after the whole block, not inside it. */
				let prev = rows[rows.length - 1].el;
				while (prev.nextElementSibling && !prev.nextElementSibling.matches(STOP_SEL)) prev = prev.nextElementSibling;
				for (const h of headers) {
					if (prev.nextElementSibling !== h) prev.after(h);
					prev = h;
				}
			} else {
				for (const h of headers) if (h.parentElement !== list) list.appendChild(h);
			}
		}

		/* Membership is position: everything between a header and the next stop
		   belongs to it. */
		/* Rebuild membership without touching rows whose state is already right:
		   fewer writes, and nothing for the observer to react to. */
		const stale = new Set(list.querySelectorAll('.sbf-in'));
		for (const { folder, sec } of active) {
			const header = this._headers.get(folder.id);
			if (!header || header.parentElement !== list) continue;
			const sel = this._secSel(folder);
			const folded = this._fold[folder.id] === true;
			let count = 0;
			const search = this._search && this._search.id === folder.id ? this._search.text : '';
			let node = header.nextElementSibling;
			while (node && !node.matches(STOP_SEL)) {
				stale.delete(node);
				const isMember = node.matches(sel);
				if (isMember) count += 1;
				let hide = folded;
				if (search) {
					if (!isMember) hide = true;
					else {
						const label = (node.querySelector('.sidebar-item-label')?.textContent || '').toLowerCase();
						hide = label.indexOf(search) < 0;
					}
				}
				this._setClass(node, 'sbf-in', true);
				this._setClass(node, 'sbf-member', isMember);
				this._setClass(node, 'sbf-hidden', hide);
				if (isMember && sec === 'coll') this._setDroppable(node, !hide);
				if (node.getAttribute('data-sbf-in') !== folder.id) node.setAttribute('data-sbf-in', folder.id);
				node = node.nextElementSibling;
			}
			this._paint(header, folder, count, folded);
		}

		for (const node of stale) {
			node.classList.remove('sbf-in', 'sbf-member', 'sbf-hidden');
			node.removeAttribute('data-sbf-in');
			this._setDroppable(node, true);
		}

		this._ensureAddButton(list);
		this._styleShowMore(list);

		/* Re-anchor to the neighbours we can see now, but never mid-drag, and
		   not until a just-finished drop has stopped settling. */
		/* Re-anchoring throws the freeze away, so it must not run while a row is
		   still under the pointer: between mousedown and the first movement
		   nothing is "sorting" yet, and clearing there undid the freeze before
		   the drag had even begun. */
		const dropPending = this._drop !== null && (Date.now() - this._dropAt) < DROP_WINDOW;
		if (!this._isSorting() && !this._dragId && !dropPending && !this._sortGuid) this._reanchor(active);
	}

	/**
	 * Take a collapsed row out of Thymer's sortable, or put it back.
	 *
	 * Its sortable scans `.sidebar-item-collection` and drops after whichever
	 * row centre is nearest above the pointer. Collapsed rows are zero-height
	 * and all stacked on the same pixel, so a folded folder put a pile of
	 * candidates at one spot and the drop resolved to a different one each
	 * time — collections landing in the wrong folder, seemingly at random.
	 * Renaming the class hides them from that scan while keeping them in the
	 * layout, and a folded folder is still a drop target because the pointer
	 * rule files anything dropped below its header into it.
	 */
	_setDroppable(node, droppable) {
		if (droppable) {
			if (!node.classList.contains(PARKED_ROW_CLASS)) return;
			node.classList.remove(PARKED_ROW_CLASS);
			node.classList.add(NATIVE_ROW_CLASS);
			return;
		}
		if (!node.classList.contains(NATIVE_ROW_CLASS)) return;
		node.classList.remove(NATIVE_ROW_CLASS);
		node.classList.add(PARKED_ROW_CLASS);
	}

	_setClass(el, cls, want) {
		if (el.classList.contains(cls) === want) return;
		if (want) el.classList.add(cls); else el.classList.remove(cls);
	}

	_header(folder) {
		let el = this._headers.get(folder.id);
		if (el) return el;
		el = document.createElement('div');
		el.className = 'sbf-hdr';
		el.setAttribute('data-sbf-id', folder.id);
		el.innerHTML =
			'<span class="sbf-chev ti ti-chevron-right"></span>' +
			'<span class="sbf-icon ti ti-folder"></span>' +
			'<span class="sbf-name"></span>' +
			'<span class="sbf-find ti ti-search" title="Filter collections in this folder"></span>' +
			'<span class="sbf-menu ti ti-dots" data-sbf-act="menu"></span>';
		el.addEventListener('click', (e) => this._onHeaderClick(e, folder.id));
		el.addEventListener('dblclick', (e) => {
			if (e.target instanceof HTMLElement && e.target.closest('.sbf-menu')) return;
			e.preventDefault(); e.stopPropagation();
			this._startRename(folder.id);
		});
		el.addEventListener('mouseenter', () => this._onHeaderEnter(folder.id));
		el.addEventListener('mouseleave', () => this._onHeaderLeave());
		this._headers.set(folder.id, el);
		return el;
	}

	/** Only write what changed: the MutationObserver is watching. */
	_paint(header, folder, count, folded) {
		if (this._renamingId === folder.id || (this._search && this._search.id === folder.id && this._searchInput)) {
			this._setClass(header, 'sbf-open', !folded);
			this._setClass(header, 'sbf-folded', folded);
			return;
		}
		let name = header.querySelector('.sbf-name');
		/* Heal a header left mid-rename or mid-filter by a previous instance
		   (a code push or a crash while the input was open): without this the
		   name span is gone for good and the folder renders blank. */
		if (!name) {
			const stray = header.querySelector('.sbf-input');
			if (stray) {
				name = document.createElement('span');
				name.className = 'sbf-name';
				stray.replaceWith(name);
			}
		}
		const icon = header.querySelector('.sbf-icon');
		if (name && name.textContent !== folder.name) name.textContent = folder.name;
		const iconCls = 'sbf-icon ti ' + folder.icon;
		if (icon && icon.className !== iconCls) icon.className = iconCls;
		this._setClass(header, 'sbf-open', !folded);
		this._setClass(header, 'sbf-folded', folded);
		this._setClass(header, 'sbf-empty', count === 0 && !this._search);
		this._setClass(header, 'sbf-searching', !!(this._search && this._search.id === folder.id));
		const tip = folded ? 'Unfold ' + folder.name : 'Fold ' + folder.name;
		if (header.getAttribute('title') !== tip) header.setAttribute('title', tip);
	}

	_reanchor(active) {
		const list = this._list();
		const rowsBySec = list ? this._rowsBySec(list) : { coll: [], pins: [] };
		const guidsBySec = {
			coll: rowsBySec.coll.map((r) => r.guid),
			pins: rowsBySec.pins.map((r) => r.guid),
		};
		/* A drop the user made HERE must always be written back as fresh
		   anchors — that is the whole point of re-anchoring. */
		const localEdit = this._dropGuid !== null;
		let changed = false;
		for (const { folder } of active) {
			const header = this._headers.get(folder.id);
			if (!header || !header.parentElement) continue;
			const sel = this._secSel(folder);
			let prev = null;
			let node = header.previousElementSibling;
			while (node) { if (node.matches(sel)) { prev = node.getAttribute('data-guid'); break; } node = node.previousElementSibling; }
			let next = null;
			node = header.nextElementSibling;
			while (node) { if (node.matches(sel)) { next = node.getAttribute('data-guid'); break; } node = node.nextElementSibling; }
			if (prev === folder.prevGuid && next === folder.nextGuid) continue;
			if (!localEdit) {
				/* Anchors are SYNCED, but each client computes them from its own
				   sidebar, and two clients can see different row sets or even a
				   different order (hidden rows, a stale window, a phone). Another
				   client's anchors then name different neighbours for the SAME
				   position — and rewriting them here fed a save the other client
				   rewrote right back: an endless config ping-pong in which every
				   save reloads the plugin on every client (the 2026-08-27
				   "whole app flickers"). So without a local drop, only a header
				   that stands somewhere its stored anchors do NOT resolve to is
				   a real change; a representation-only difference is left alone. */
				const guids = guidsBySec[this._secOf(folder)];
				const plain = this._plainGap(folder, guids);
				if (plain !== null) {
					const g = Math.max(0, Math.min(guids.length, plain));
					const expPrev = g > 0 ? guids[g - 1] : null;
					const expNext = g < guids.length ? guids[g] : null;
					if (prev === expPrev && next === expNext) continue;
				}
			}
			folder.prevGuid = prev; folder.nextGuid = next; changed = true;
		}
		/* The drop has been resolved into fresh anchors; forget it. */
		this._dropGuid = null;
		this._drop = null;
		this._frozen = null;
		if (changed) this._touch();
	}

	/** Make Thymer's "Show more..." row look like one of our folder headers.
	 *  The Pinned section (above Collections) has a "Show more..." of its own
	 *  with the SAME class, so only the toggle after the Collections heading
	 *  is ours to style — and one decorated by an older version is healed. */
	_styleShowMore(list) {
		const heading = list.querySelector('.sidebar-item-collsheading');
		let row = null;
		for (const t of list.querySelectorAll('.sidebar-item-show-hidden-toggle')) {
			if (!row && (!heading || (heading.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING))) {
				row = t;
				continue;
			}
			t.classList.remove('sbf-more');
			t.querySelector('.sbf-more-ico')?.remove();
		}
		if (!row) return;
		this._setClass(row, 'sbf-more', true);
		if (row.querySelector('.sbf-more-ico')) return;
		const label = row.querySelector('.sidebar-item-label');
		if (!label) return;
		const ico = document.createElement('span');
		ico.className = 'ti ti-folders sbf-more-ico';
		label.before(ico);
	}

	/** A folder-plus button in each section's heading, beside Thymer's own. */
	_ensureAddButton(list) {
		this._addButtonIn(list.querySelector('.sidebar-item-collsheading'), undefined);
		/* The Pinned heading has no class of its own, so find it the only
		   reliable way: the nearest heading above the first pin row. */
		const pin = list.querySelector(PIN_ROW_SEL);
		let pinHeading = null;
		if (pin) {
			let node = pin.previousElementSibling;
			while (node) {
				if (node.matches('.sidebar-item-heading')) { pinHeading = node; break; }
				node = node.previousElementSibling;
			}
		}
		this._addButtonIn(pinHeading, 'pins');
	}

	/**
	 * Built to Thymer's own heading-button markup, character for character:
	 * an inline-flex div carrying `button-normal-hover` around a `.ti` span
	 * with 5px padding. The classes alone were not enough — our div picked up
	 * a block-level display, and the hover pill only renders around the glyph
	 * the way the native + does inside that inline-flex box.
	 */
	_addButtonIn(heading, sec) {
		if (!heading || heading.querySelector('.sbf-add')) return;
		const btn = document.createElement('div');
		btn.className = 'sbf-add cursor-pointer collapsed-hidden button-normal-hover tooltip sidebar-item-hover-only';
		btn.setAttribute('style', 'display: inline-flex; align-items: center;');
		btn.setAttribute('data-tooltip', sec === 'pins' ? 'New Pins Folder' : 'New Collections Folder');
		btn.innerHTML = '<span class="ti ti-folder" style="padding: 5px"></span>';
		btn.addEventListener('click', (e) => {
			e.preventDefault(); e.stopPropagation();
			this._createFolder(0, true, sec);
		});
		const plus = heading.querySelector('[event="onCollectionNewDirect"]');
		if (plus) plus.before(btn); else heading.appendChild(btn);
	}


	/* ── Panel ─────────────────────────────────────────────────────────── */

	/**
	 * The folders panel: every folder listed in sidebar order, each with the
	 * controls that used to require dragging. Positioning here is arithmetic,
	 * not geometry, which is why it behaves the same every time.
	 */
	_openPanel() {
		if (this._stale()) return;
		/* a modal left by a previous instance is not ours to reuse */
		document.querySelectorAll('.sbf-back').forEach((n) => n.remove());
		this._panelBack = null;
		this._panelEl = null;
		if (this._panelEl && this._panelEl.isConnected) { this._renderPanel(); return; }
		this._closePop();
		const back = document.createElement('div');
		back.className = 'sbf-back';
		back.addEventListener('mousedown', (e) => { if (e.target === back) this._closeManager(); });
		const box = document.createElement('div');
		box.className = 'sbf-panel';
		box.addEventListener('mousedown', (e) => e.stopPropagation());
		back.appendChild(box);
		document.body.appendChild(back);
		this._panelBack = back;
		this._panelEl = box;
		this._renderPanel();
	}

	_closeManager() {
		this._panelEditing = null;
		this._panelIcons = null;
		if (this._panelBack) this._panelBack.remove();
		this._panelBack = null;
		this._panelEl = null;
	}

	_renderPanel() {
		if (this._stale()) { this._closeManager(); return; }
		const host = this._panelEl;
		if (!host || !host.isConnected) return;
		const list = this._list();
		const rowsBySec = list ? this._rowsBySec(list) : { coll: [], pins: [] };
		const nameOf = (sec, guid) => {
			const row = rowsBySec[sec].find((r) => r.guid === guid);
			return (row && row.el.querySelector('.sidebar-item-label')?.textContent?.trim()) || null;
		};

		host.innerHTML = '';

		const close = document.createElement('button');
		close.type = 'button';
		close.className = 'sbf-p-close';
		close.title = 'Close';
		close.innerHTML = '<span class="ti ti-x"></span>';
		close.addEventListener('click', () => this._closeManager());
		host.appendChild(close);

		const h1 = document.createElement('h1');
		h1.textContent = 'Dumb Folders';
		host.appendChild(h1);
		const sub = document.createElement('p');
		sub.className = 'sbf-p-sub';
		sub.textContent = 'A folder groups the rows beneath it, in the Collections list or in Pins. Move one with the arrows and it changes what falls under it; nothing else in the sidebar is ever moved.';
		host.appendChild(sub);

		/* One group per sidebar section, in sidebar order: Pinned above
		   Collections, each with its own heading and its own plus. Grouping,
		   not tabs — the modal mirrors the sidebar, and tabs would hide half
		   the folders behind a click. */
		const ordered = this._orderedFolders();
		const group = (label, sec, folders, canAdd) => {
			const head = document.createElement('div');
			head.className = 'sbf-p-sec';
			const lab = document.createElement('span');
			lab.className = 'sbf-p-sec-label';
			lab.textContent = label;
			head.appendChild(lab);
			if (canAdd) {
				const plus = document.createElement('button');
				plus.type = 'button';
				plus.className = 'sbf-p-sec-add';
				plus.title = sec === 'pins' ? 'New Pins Folder' : 'New Collections Folder';
				plus.innerHTML = '<span class="ti ti-plus"></span><span>New</span>';
				plus.addEventListener('click', () => {
					const folder = this._createFolder(0, false, sec === 'pins' ? 'pins' : undefined);
					if (!folder) return;
					this._panelEditing = folder.id;
					this._renderPanel();
				});
				head.appendChild(plus);
			}
			host.appendChild(head);
			if (!folders.length) {
				const empty = document.createElement('div');
				empty.className = 'sbf-p-empty';
				empty.textContent = 'No folders here yet.';
				host.appendChild(empty);
				return;
			}
			const listEl = document.createElement('div');
			listEl.className = 'sbf-p-list';
			folders.forEach((folder, i) => listEl.appendChild(this._panelRow(folder, i, folders, rowsBySec, nameOf)));
			host.appendChild(listEl);
		};
		const pinFolders = ordered.filter((f) => this._secOf(f) === 'pins');
		const collFolders = ordered.filter((f) => this._secOf(f) === 'coll');
		if (rowsBySec.pins.length || pinFolders.length) group('Pinned', 'pins', pinFolders, rowsBySec.pins.length > 0);
		group('Collections', 'coll', collFolders, true);

		const hint = document.createElement('p');
		hint.className = 'sbf-p-hint';
		hint.textContent = 'Drag collections or pins in the sidebar to move them between folders, exactly as you always have. Fold a folder by clicking its header.';
		host.appendChild(hint);
	}

	_panelRow(folder, index, ordered, rowsBySec, nameOf) {
		const sec = this._secOf(folder);
		const guids = rowsBySec[sec].map((r) => r.guid);
		const row = document.createElement('div');
		row.className = 'sbf-p-row' + (this._panelEditing === folder.id ? ' is-editing' : '');

		/* The folder's icon doubles as the button that changes it. A palette
		   glyph sat here before and read as "change the colour". */
		const icon = document.createElement('button');
		icon.type = 'button';
		icon.className = 'sbf-p-btn sbf-p-iconbtn';
		icon.title = 'Change Icon';
		icon.innerHTML = '<span class="ti ' + folder.icon + '"></span>';
		icon.addEventListener('click', () => {
			this._panelIcons = this._panelIcons === folder.id ? null : folder.id;
			this._renderPanel();
		});
		row.appendChild(icon);

		const name = document.createElement('div');
		name.className = 'sbf-p-name';
		if (this._panelEditing === folder.id) {
			const input = document.createElement('input');
			input.value = folder.name;
			/* Commit as you type. Committing on blur meant the rename depended on
			   the input still holding focus when it ended, and in a modal any
			   re-render or a click on another control takes that away — the typed
			   name was simply lost. Enter and Escape just close the editor. */
			input.addEventListener('input', () => {
				const value = input.value.trim();
				if (!value || value === folder.name) return;
				folder.name = value;
				this._touch();
				this._sync();
			});
			input.addEventListener('keydown', (e) => {
				e.stopPropagation();
				if (e.key !== 'Enter' && e.key !== 'Escape') return;
				e.preventDefault();
				this._panelEditing = null;
				this._renderPanel();
			});
			name.appendChild(input);
			setTimeout(() => { input.focus(); input.select(); }, 0);
		} else {
			name.textContent = folder.name;
		}
		row.appendChild(name);

		/* Where it sits, in the terms you'd describe it: which collection it is
		   above. That is the whole meaning of a folder's position. */
		const where = document.createElement('span');
		where.className = 'sbf-p-where';
		const first = folder.nextGuid ? nameOf(sec, folder.nextGuid) : null;
		where.textContent = first ? 'above ' + first : 'at the end';
		row.appendChild(where);

		const acts = document.createElement('div');
		acts.className = 'sbf-p-acts';
		const btn = (glyph, title, disabled, fn, danger) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'sbf-p-btn' + (danger ? ' is-danger' : '');
			b.title = title;
			b.disabled = !!disabled;
			b.innerHTML = '<span class="ti ' + glyph + '"></span>';
			if (!disabled) b.addEventListener('click', fn);
			acts.appendChild(b);
			return b;
		};
		const gap = this._gapOf(folder, guids);
		/* Arrows never cross the section boundary, so first/last is judged
		   within the folder's own section. */
		const sameSec = ordered.filter((f) => this._secOf(f) === sec);
		const si = sameSec.indexOf(folder);
		btn('ti-chevron-up', 'Move Up', si === 0 && gap === 0, () => this._moveFolder(folder.id, -1));
		btn('ti-chevron-down', 'Move Down', si === sameSec.length - 1 && gap >= guids.length, () => this._moveFolder(folder.id, 1));
		btn('ti-pencil', 'Rename', false, () => {
			this._panelEditing = this._panelEditing === folder.id ? null : folder.id;
			this._renderPanel();
		});
		btn('ti-trash', sec === 'pins' ? 'Delete Folder (pins stay)' : 'Delete Folder (collections stay)', false, () => {
			this._deleteFolder(folder.id);
			this._renderPanel();
		}, true);
		row.appendChild(acts);

		if (this._panelIcons !== folder.id) return row;

		const wrap = document.createElement('div');
		wrap.appendChild(row);
		const search = document.createElement('input');
		search.className = 'sbf-p-search';
		search.placeholder = 'Search icons…';
		wrap.appendChild(search);
		const grid = document.createElement('div');
		grid.className = 'sbf-p-icons';
		const cells = ICONS.map((glyph) => {
			const cell = document.createElement('div');
			cell.className = 'sbf-p-ic' + (glyph === folder.icon ? ' is-current' : '');
			cell.title = glyph.slice(3).replace(/-/g, ' ');
			cell.innerHTML = '<span class="ti ' + glyph + '"></span>';
			cell.addEventListener('click', () => {
				folder.icon = glyph;
				this._panelIcons = null;
				this._touch();
				this._sync();
				this._renderPanel();
			});
			grid.appendChild(cell);
			return { glyph, cell };
		});
		search.addEventListener('keydown', (e) => e.stopPropagation());
		search.addEventListener('input', () => {
			const q = search.value.trim().toLowerCase().replace(/\s+/g, '-');
			for (const { glyph, cell } of cells) cell.style.display = !q || glyph.indexOf(q) >= 0 ? '' : 'none';
		});
		wrap.appendChild(grid);
		setTimeout(() => search.focus(), 0);
		return wrap;
	}

	/* ── Folder operations ─────────────────────────────────────────────── */

	/** Folders that are actually on screen, top to bottom (pins render above
	 *  the Collections heading, so pin folders list first). */
	_orderedFolders() {
		const list = this._list();
		const rowsBySec = list ? this._rowsBySec(list) : { coll: [], pins: [] };
		const guidsBySec = {
			coll: rowsBySec.coll.map((r) => r.guid),
			pins: rowsBySec.pins.map((r) => r.guid),
		};
		return this._folders
			.map((folder) => {
				const sec = this._secOf(folder);
				const gap = sec === 'pins' && !rowsBySec.pins.length ? null : this._gapOf(folder, guidsBySec[sec]);
				return { folder, sec, gap };
			})
			.filter((x) => x.gap !== null)
			.sort((a, b) => (a.sec !== b.sec ? (a.sec === 'pins' ? -1 : 1) : a.gap - b.gap || a.folder.seq - b.folder.seq))
			.map((x) => x.folder);
	}

	/**
	 * Move a folder one step up or down.
	 *
	 * A step is either past the folder sharing this position, or into the next
	 * position along. Dragging has been the source of every positioning bug in
	 * this plugin, so the panel does it this way instead: two integers change,
	 * nothing is inferred from geometry, and the result is the same every time.
	 */
	_moveFolder(id, dir) {
		if (this._stale()) return;
		const folder = this._folders.find((f) => f.id === id);
		const list = this._list();
		if (!folder || !list) return;
		const sec = this._secOf(folder);
		const rows = this._liveRows(list, this._secSel(folder));
		const guids = rows.map((r) => r.guid);
		const gap = this._gapOf(folder, guids);
		if (gap === null) return;

		const here = this._folders
			.filter((f) => this._secOf(f) === sec && this._gapOf(f, guids) === gap)
			.sort((a, b) => a.seq - b.seq);
		const at = here.findIndex((f) => f.id === id);
		const neighbour = here[at + dir];
		/* Swapping below the run-owning header of a FOLDED folder would slot
		   this one between that header and its hidden members — an invisible
		   position that steals them all. Step past the whole folded run
		   instead, exactly as the drag's visible-gap rule does. */
		const runOwner = here[here.length - 1];
		const foldedRunHere = dir === 1 && neighbour && neighbour === runOwner
			&& this._fold[neighbour.id] === true
			&& gap < rows.length && rows[gap].el.classList.contains('sbf-hidden');
		if (neighbour && !foldedRunHere) {
			const tmp = folder.seq;
			folder.seq = neighbour.seq;
			neighbour.seq = tmp;
		} else {
			let target = gap + dir;
			while (target >= 0 && target <= guids.length && !this._gapVisible(rows, target)) target += dir;
			if (target < 0 || target > guids.length) return;
			this._setGap(folder, target, guids);
			let where = dir === 1 ? 'first' : 'last';
			/* Landing bottom-most at a gap whose first row is hidden would
			   adopt a folded folder's members from under its header. */
			if (where === 'last' && target < rows.length && rows[target].el.classList.contains('sbf-hidden')) where = 'first';
			folder.seq = this._seqAt(sec, target, guids, where, folder);
		}
		this._touch();
		this._sync();
		this._renderPanel();
	}

	/** A seq that puts a folder first or last among its own section's folders
	 *  already at `gap`. `guids` must be that section's rows. */
	_seqAt(sec, gap, guids, where, exclude) {
		const seqs = this._folders
			.filter((f) => f !== exclude && this._secOf(f) === sec && this._gapOf(f, guids) === gap)
			.map((f) => f.seq);
		if (!seqs.length) return 0;
		return where === 'first' ? Math.min(...seqs) - 1 : Math.max(...seqs) + 1;
	}

	/** Re-anchor a folder to a gap, keeping it pinned to a collection either side. */
	_setGap(folder, gap, guids) {
		const n = guids.length;
		const g = Math.max(0, Math.min(n, gap));
		folder.prevGuid = g > 0 ? guids[g - 1] : null;
		folder.nextGuid = g < n ? guids[g] : null;
	}

	_createFolder(gap, rename, sec) {
		if (this._stale()) return null;
		const list = this._list();
		const inPins = sec === 'pins';
		const rows = list ? this._liveRows(list, inPins ? PIN_ROW_SEL : COLL_ROW_SEL) : [];
		if (inPins && !rows.length) {
			try { this.ui.addToaster('Pin something first — a folder in Pins groups pinned items.'); } catch { }
			return null;
		}
		const g = Math.max(0, Math.min(rows.length, gap || 0));
		const guids = rows.map((r) => r.guid);
		const folder = {
			id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
			name: 'Folder',
			icon: 'ti-folder',
			prevGuid: g > 0 ? rows[g - 1].guid : null,
			nextGuid: g < rows.length ? rows[g].guid : null,
			seq: this._seqAt(inPins ? 'pins' : 'coll', g, guids, 'first', null),
		};
		if (inPins) folder.sec = 'pins';
		this._folders.push(folder);
		this._touch();
		this._sync();
		if (rename) setTimeout(() => this._startRename(folder.id), 0);
		return folder;
	}

	_deleteFolder(id) {
		if (this._stale()) return;
		this._folders = this._folders.filter((f) => f.id !== id);
		const el = this._headers.get(id);
		if (el) { el.remove(); this._headers.delete(id); }
		delete this._fold[id];
		this._saveFold();
		this._touch();
		this._sync();
	}

	_toggleFold(id) {
		this._fold[id] = !(this._fold[id] === true);
		if (!this._fold[id]) delete this._fold[id];
		this._saveFold();
		this._closePop();
		this._sync();
	}

	_startRename(id) {
		const folder = this._folders.find((f) => f.id === id);
		const header = this._headers.get(id);
		if (!folder || !header) return;
		if (document.querySelector('.sidebar.sidebar-collapsed')) return;
		const name = header.querySelector('.sbf-name');
		if (!name) return;
		this._closePop();
		this._renamingId = id;
		const input = document.createElement('input');
		input.className = 'sbf-input';
		input.value = folder.name;
		name.replaceWith(input);
		input.focus();
		input.select();
		let done = false;
		const finish = (commit) => {
			if (done) return;
			done = true;
			this._renamingId = null;
			const value = input.value.trim();
			if (commit && value && value !== folder.name) { folder.name = value; this._touch(); }
			const span = document.createElement('span');
			span.className = 'sbf-name';
			span.textContent = folder.name;
			input.replaceWith(span);
			this._sync();
			/* Hand keyboard control back to the editor's virtual input, or the
			   app stops receiving keys after our input blurs. */
			try { window.g_virtual_input?.$textarea?.focus(); } catch { }
		};
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Enter') { e.preventDefault(); finish(true); }
			else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
		});
		input.addEventListener('blur', () => finish(true));
		input.addEventListener('mousedown', (e) => e.stopPropagation());
		input.addEventListener('click', (e) => e.stopPropagation());
	}

	/**
	 * Filter the collections inside one folder. Large folders are exactly where
	 * folding costs you the ability to see what's in them, so the magnifier
	 * narrows the folder in place: non-matching rows collapse the same way a
	 * fold does, which keeps the sortable's geometry sane.
	 */
	_startSearch(id) {
		const folder = this._folders.find((f) => f.id === id);
		const header = this._headers.get(id);
		if (!folder || !header || this._isRail()) return;
		if (this._search && this._search.id === id) { this._endSearch(); return; }
		this._closePop();
		if (this._renamingId) return;
		if (this._fold[id] === true) { delete this._fold[id]; this._saveFold(); }
		const name = header.querySelector('.sbf-name');
		if (!name) return;
		this._search = { id, text: '' };
		const input = document.createElement('input');
		input.className = 'sbf-input sbf-search-input';
		input.placeholder = 'Filter ' + folder.name + '…';
		this._searchInput = input;
		name.replaceWith(input);
		input.focus();
		const finish = () => this._endSearch();
		input.addEventListener('input', () => {
			this._search = { id, text: input.value.trim().toLowerCase() };
			this._sync();
		});
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Escape') { e.preventDefault(); finish(); return; }
			if (e.key === 'Enter') {
				e.preventDefault();
				const visible = this._members(header).filter((r) => !r.classList.contains('sbf-hidden'));
				if (visible.length) visible[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
				finish();
			}
		});
		input.addEventListener('blur', finish);
		input.addEventListener('mousedown', (e) => e.stopPropagation());
		input.addEventListener('click', (e) => e.stopPropagation());
	}

	_endSearch() {
		const input = this._searchInput;
		this._searchInput = null;
		const id = this._search ? this._search.id : null;
		this._search = null;
		if (input && input.parentElement) {
			const folder = this._folders.find((f) => f.id === id);
			const span = document.createElement('span');
			span.className = 'sbf-name';
			span.textContent = folder ? folder.name : '';
			input.replaceWith(span);
		}
		this._sync();
		try { window.g_virtual_input?.$textarea?.focus(); } catch { }
	}

	/** The rows belonging to a header, in order (its own section only). */
	_members(header) {
		const id = header.getAttribute('data-sbf-id');
		const folder = this._folders.find((f) => f.id === id);
		const sel = folder ? this._secSel(folder) : COLL_ROW_SEL;
		const out = [];
		let node = header.nextElementSibling;
		while (node && !node.matches(STOP_SEL)) {
			if (node.matches(sel)) out.push(node);
			node = node.nextElementSibling;
		}
		return out;
	}

	/* ── Header interaction ────────────────────────────────────────────── */

	_onHeaderClick(e, id) {
		if (this._stale()) return;
		e.preventDefault();
		e.stopPropagation();
		if (this._movedWhilePressed) return;
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (target && target.closest('.sbf-menu')) { this._openMenu(id, target.closest('.sbf-menu')); return; }
		if (target && target.closest('.sbf-find')) { this._startSearch(id); return; }
		if (this._renamingId === id) return;
		this._toggleFold(id);
	}

	_onHeaderEnter(id) {
		if (!this._isRail()) return;
		if (this._fold[id] !== true) return;
		if (this._popTimer) clearTimeout(this._popTimer);
		this._popTimer = setTimeout(() => this._openFlyout(id), 140);
	}

	_onHeaderLeave() {
		if (this._popTimer) clearTimeout(this._popTimer);
		if (this._popKind !== 'flyout' || this._popPinned) return;
		this._popTimer = setTimeout(() => {
			if (this._popKind === 'flyout' && !(this._pop && this._pop.matches(':hover'))) this._closePop();
		}, 220);
	}

	_isRail() {
		const sb = document.querySelector('.sidebar');
		return !!sb && sb.classList.contains('sidebar-collapsed');
	}

	/* ── Popups: flyout, menu, icon picker ─────────────────────────────── */

	_closePop() {
		this._popPinned = false;
		if (this._popTimer) { clearTimeout(this._popTimer); this._popTimer = null; }
		if (this._pop) { this._pop.remove(); this._pop = null; }
		for (const el of this._headers.values()) el.classList.remove('sbf-lit');
		this._popKind = null;
		this._popFolderId = null;
	}

	_popup(anchor, kind, id) {
		this._closePop();
		const pop = document.createElement('div');
		pop.className = 'sbf-pop' + (kind === 'icons' ? ' sbf-icons' : '');
		pop.addEventListener('mouseenter', () => { if (this._popTimer) clearTimeout(this._popTimer); });
		pop.addEventListener('mouseleave', () => { if (kind === 'flyout' && !this._popPinned) this._onHeaderLeave(); });
		document.body.appendChild(pop);
		this._pop = pop;
		this._popKind = kind;
		this._popFolderId = id;
		this._place(pop, anchor);
		return pop;
	}

	_place(pop, anchor) {
		const r = anchor.getBoundingClientRect();
		pop.style.left = '0px';
		pop.style.top = '0px';
		const w = pop.offsetWidth || 200;
		const h = pop.offsetHeight || 120;
		let left = r.right + 8;
		if (left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 8);
		let top = r.top - 4;
		if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
		pop.style.left = left + 'px';
		pop.style.top = top + 'px';
	}

	_openFlyout(id) {
		const folder = this._folders.find((f) => f.id === id);
		const header = this._headers.get(id);
		if (!folder || !header) return;
		const members = this._members(header);
		const pop = this._popup(header, 'flyout', id);
		header.classList.add('sbf-lit');
		const head = document.createElement('div');
		head.className = 'sbf-pop-head';
		const title = document.createElement('span');
		title.className = 'sbf-pop-title';
		title.textContent = folder.name;
		head.appendChild(title);
		if (members.length > 1) {
			const find = document.createElement('span');
			find.className = 'sbf-pop-find ti ti-search';
			find.setAttribute('title', 'Filter ' + folder.name);
			find.addEventListener('click', (e) => {
				e.preventDefault(); e.stopPropagation();
				this._flyoutSearch(pop, head, folder);
			});
			head.appendChild(find);
		}
		pop.appendChild(head);
		if (!members.length) {
			const empty = document.createElement('div');
			empty.className = 'sbf-row';
			empty.style.opacity = '.6';
			empty.textContent = 'Empty';
			pop.appendChild(empty);
		}
		for (const row of members) {
			const label = row.querySelector('.sidebar-item-label');
			const glyph = row.querySelector('.sidebar-item-icon .ti');
			const item = document.createElement('div');
			item.className = 'sbf-row' + (row.classList.contains('is-focused') ? ' sbf-here' : '');
			const ic = document.createElement('span');
			ic.className = 'ti ' + ([...(glyph ? glyph.classList : [])].find((c) => c.indexOf('ti-') === 0) || 'ti-file');
			const tx = document.createElement('span');
			tx.textContent = (label && label.textContent.trim()) || 'Collection';
			item.appendChild(ic);
			item.appendChild(tx);
			item.addEventListener('click', (e) => {
				e.preventDefault(); e.stopPropagation();
				this._closePop();
				/* The sidebar delegates clicks on .sidebar-item, so replaying one
				   on the real (folded, zero-height) row navigates exactly as a
				   click on the visible row would. */
				row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
			});
			pop.appendChild(item);
		}
		this._place(pop, header);
	}

	/**
	 * Filter inside an open flyout. Same need as the in-sidebar magnifier, but
	 * the rail is where you can see the least, so a folded folder with a long
	 * list needs it most. Typing pins the flyout open — it normally closes when
	 * the pointer leaves, which would yank it away mid-word.
	 */
	_flyoutSearch(pop, head, folder) {
		const title = head.querySelector('.sbf-pop-title');
		if (!title) return;
		this._popPinned = true;
		const rows = [...pop.querySelectorAll('.sbf-row')];
		const input = document.createElement('input');
		input.className = 'sbf-pop-input';
		input.placeholder = 'Filter ' + folder.name + '…';
		head.replaceWith(input);
		input.focus();
		const apply = () => {
			const q = input.value.trim().toLowerCase();
			for (const row of rows) {
				const hit = !q || row.textContent.toLowerCase().indexOf(q) >= 0;
				this._setClass(row, 'sbf-off', !hit);
			}
			this._place(pop, this._headers.get(this._popFolderId) || pop);
		};
		input.addEventListener('input', apply);
		input.addEventListener('mousedown', (e) => e.stopPropagation());
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Escape') { e.preventDefault(); this._closePop(); return; }
			if (e.key === 'Enter') {
				e.preventDefault();
				const first = rows.find((r) => !r.classList.contains('sbf-off'));
				if (first) first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
			}
		});
	}

	_openMenu(id, anchor) {
		const folder = this._folders.find((f) => f.id === id);
		if (!folder) return;
		const pop = this._popup(anchor || this._headers.get(id), 'menu', id);
		const add = (icon, label, fn) => {
			const row = document.createElement('div');
			row.className = 'sbf-row';
			row.innerHTML = '<span class="ti ' + icon + '"></span><span></span>';
			row.lastChild.textContent = label;
			row.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this._closePop(); fn(); });
			pop.appendChild(row);
		};
		const folded = this._fold[id] === true;
		add(folded ? 'ti-chevron-down' : 'ti-chevron-right', folded ? 'Unfold' : 'Fold', () => this._toggleFold(id));
		add('ti-pencil', 'Rename', () => this._startRename(id));
		add(folder.icon, 'Change Icon', () => setTimeout(() => this._openIcons(id), 0));
		const sep = document.createElement('div');
		sep.className = 'sbf-sep';
		pop.appendChild(sep);
		add('ti-folder', 'New Folder Below', () => {
			const list = this._list();
			const rows = list ? this._liveRows(list, this._secSel(folder)) : [];
			const guids = rows.map((r) => r.guid);
			const gap = this._gapOf(folder, guids);
			this._createFolder((gap === null ? 0 : gap) + 1, true, this._secOf(folder) === 'pins' ? 'pins' : undefined);
		});
		add('ti-folders', 'Manage Folders…', () => this._openPanel());
		add('ti-trash', 'Delete Folder', () => this._deleteFolder(id));
		const del = pop.lastChild;
		if (del) del.setAttribute('title', 'Removes the grouping only: everything stays in the sidebar');
		this._place(pop, anchor || this._headers.get(id));
	}

	_openIcons(id) {
		const folder = this._folders.find((f) => f.id === id);
		const header = this._headers.get(id);
		if (!folder || !header) return;
		const pop = this._popup(header, 'icons', id);
		this._popPinned = true;

		const input = document.createElement('input');
		input.className = 'sbf-pop-input';
		input.placeholder = 'Search icons…';
		pop.appendChild(input);

		const grid = document.createElement('div');
		grid.className = 'sbf-icon-grid';
		pop.appendChild(grid);

		const empty = document.createElement('div');
		empty.className = 'sbf-icon-none';
		empty.textContent = 'No icon matches';
		empty.style.display = 'none';
		pop.appendChild(empty);

		const cells = ICONS.map((name) => {
			const cell = document.createElement('div');
			cell.className = 'sbf-ic' + (name === folder.icon ? ' sbf-here' : '');
			cell.setAttribute('title', name.slice(3).replace(/-/g, ' '));
			cell.innerHTML = '<span class="ti ' + name + '"></span>';
			cell.addEventListener('click', (e) => {
				e.preventDefault(); e.stopPropagation();
				folder.icon = name;
				this._touch();
				this._closePop();
				this._sync();
			});
			grid.appendChild(cell);
			return { name, cell };
		});

		const apply = () => {
			const q = input.value.trim().toLowerCase().replace(/\s+/g, '-');
			let shown = 0;
			for (const { name, cell } of cells) {
				const hit = !q || name.indexOf(q) >= 0;
				cell.style.display = hit ? '' : 'none';
				if (hit) shown += 1;
			}
			empty.style.display = shown ? 'none' : '';
		};
		input.addEventListener('input', apply);
		input.addEventListener('mousedown', (e) => e.stopPropagation());
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Escape') { e.preventDefault(); this._closePop(); return; }
			if (e.key === 'Enter') {
				e.preventDefault();
				const first = cells.find((c) => c.cell.style.display !== 'none');
				if (first) first.cell.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
			}
		});

		this._place(pop, header);
		input.focus();
	}


	/* ── Mouse: folder-header drag, sort tracking, click-away ──────────── */

	_onMouseDown(e) {
		if (!(e instanceof MouseEvent) || e.button !== 0) return;
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (!target) return;

		/* Remember which collection Thymer is about to sort, so a folder whose
		   neighbour is that row can fall back to its other neighbour. */
		const row = target.closest(ROW_SEL);
		this._sortGuid = row ? row.getAttribute('data-guid') : null;
		this._ptrY = e.clientY;
		if (this._sortGuid) this._freeze(this._sortGuid);

		if (this._pop && !target.closest('.sbf-pop') && !target.closest('.sbf-hdr')) this._closePop();
	}

	/**
	 * Pin every header to the collections around it, ignoring the row about to
	 * be dragged: `before` is its first remaining member, `after` is the
	 * collection above it. Both are needed — with only `before`, dragging a
	 * folder's last collection out left the header with nothing to hold onto
	 * and it shot to the bottom of the list mid-drag.
	 */
	_freeze(skipGuid) {
		const list = this._list();
		if (!list) return;
		this._frozen = new Map();
		for (const folder of this._folders) {
			const header = this._headers.get(folder.id);
			if (!header || header.parentElement !== list) continue;
			const sel = this._secSel(folder);
			let before = null;
			let node = header.nextElementSibling;
			while (node && !node.matches(STOP_SEL)) {
				if (node.matches(sel)) {
					const guid = node.getAttribute('data-guid');
					if (guid && guid !== skipGuid) { before = guid; break; }
				}
				node = node.nextElementSibling;
			}
			let after = null;
			node = header.previousElementSibling;
			while (node) {
				if (node.matches(sel)) {
					const guid = node.getAttribute('data-guid');
					if (guid && guid !== skipGuid) { after = guid; break; }
				}
				node = node.previousElementSibling;
			}
			this._frozen.set(folder.id, { before, after });
		}
	}

	_onPointerDown(e) {
		if (e.button !== 0 || e.pointerType === 'touch') return;
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (!target) return;
		const header = target.closest('.sbf-hdr');
		this._movedWhilePressed = false;
		if (!header || target.closest('.sbf-menu') || target.closest('.sbf-find') || target.closest('.sbf-input')) return;
		const id = header.getAttribute('data-sbf-id');
		if (!id || this._renamingId || this._search) return;
		if (this._isRail()) return;   // no room to drag in a 62px rail
		this._dragStart = { x: e.clientX, y: e.clientY, id, pointerId: e.pointerId };
	}

	_onPointerMove(e) {
		if (!this._dragStart) return;
		if (!this._dragId) {
			const dx = Math.abs(e.clientX - this._dragStart.x);
			const dy = Math.abs(e.clientY - this._dragStart.y);
			if (dx < 5 && dy < 5) return;
			this._dragId = this._dragStart.id;
			this._movedWhilePressed = true;
			document.body.classList.add('sbf-dragging');
			const header = this._headers.get(this._dragId);
			if (header) header.classList.add('sbf-lifted');
			this._closePop();
			/* Capture on <body>, which never gets re-rendered out from under us,
			   so the pointerup arrives even if the release happens outside the
			   window. Without this a drag that ended off-window left the whole
			   sidebar stuck in drag state. */
			try { document.body.setPointerCapture(this._dragStart.pointerId); } catch { }
		}
		this._updateDragTarget(e.clientY);
	}

	_onPointerUp(e) {
		if (!this._dragStart && !this._dragId) return;
		/* Commit before releasing capture: the release queues a
		   lostpointercapture, and that handler cancels a live drag. */
		this._commitDrag();
		try { if (document.body.hasPointerCapture(e.pointerId)) document.body.releasePointerCapture(e.pointerId); } catch { }
	}

	_onMouseUp(e) {
		this._dragStart = null;
		if (this._sortGuid) {
			/* This listener is on document/capture, so it runs before the
			   sortable's own window handler commits the move: header rects read
			   here are the ones the user was actually aiming at. */
			const mids = new Map();
			for (const [id, el] of this._headers) {
				if (!el.parentElement) continue;
				const r = el.getBoundingClientRect();
				mids.set(id, r.top + r.height / 2);
			}
			this._dropGuid = this._sortGuid;
			if (e && typeof e.clientY === 'number') this._ptrY = e.clientY;
			this._drop = { y: this._ptrY, mids };
			this._dropAt = Date.now();
			/* Thymer takes a few renders to settle after a drop; make sure a
			   final pass runs once the drop window has expired so the chosen
			   side gets written back to the anchors. */
			setTimeout(() => this._sync(), DROP_WINDOW + 60);
		}
		this._sortGuid = null;
		setTimeout(() => { this._movedWhilePressed = false; }, 0);
	}

	/** End of a folder-header drag: write the new boundary, drop all drag state. */
	_commitDrag() {
		const id = this._dragId;
		const gap = this._dragGap;
		this._dragStart = null;
		this._dragId = null;
		this._dragGap = null;
		document.body.classList.remove('sbf-dragging');
		if (id) {
			const header = this._headers.get(id);
			if (header) header.classList.remove('sbf-lifted');
		}
		this._clearDragLine();
		if (id && gap !== null && gap !== undefined) {
			const folder = this._folders.find((f) => f.id === id);
			const list = this._list();
			const rows = folder && list ? this._liveRows(list, this._secSel(folder)) : [];
			if (folder) {
				folder.prevGuid = gap > 0 ? rows[gap - 1].guid : null;
				folder.nextGuid = gap < rows.length ? rows[gap].guid : null;
				/* Dropping onto a boundary another folder already holds is a tie.
				   The line is drawn at the top of the folder sitting there, so
				   the drop means "above that one". */
				folder.seq = this._seqAt(this._secOf(folder), gap, rows.map((r) => r.guid), 'first', folder);
				this._touch();
			}
		}
		this._sync();
		setTimeout(() => { this._movedWhilePressed = false; }, 0);
	}

























	/**
	 * Nearest gap to the pointer, with a line to show it. Every gap is a valid
	 * target: a folder can be dropped above or below another folder, or into
	 * the middle of a run of collections.
	 *
	 * A gap is drawn (and measured) at the top of the FOLDER that starts there,
	 * not at the top of that folder's first collection. Those are different
	 * lines: the second one sits between a header and its contents and reads as
	 * "dropping inside this folder", which is never what a folder drag does.
	 * Dragging up shows the line above the folder you're passing; dragging down
	 * shows it below that folder and everything in it.
	 */
	_gapY(rows, g) {
		if (g >= rows.length) {
			if (!rows.length) return 0;
			let tail = rows[rows.length - 1].el;
			let trailing = null;
			let node = tail.nextElementSibling;
			while (node && node.matches('.sbf-hdr')) {
				if (!trailing) trailing = node;
				node = node.nextElementSibling;
			}
			const box = trailing || tail;
			return trailing ? box.getBoundingClientRect().top : box.getBoundingClientRect().bottom;
		}
		const el = rows[g].el;
		let header = null;
		let node = el.previousElementSibling;
		while (node && node.matches('.sbf-hdr')) { header = node; node = node.previousElementSibling; }
		return (header || el).getBoundingClientRect().top;
	}

	/**
	 * A gap the user can actually see. The gaps between a folded folder's
	 * hidden members all measure at the same pixel (zero-height rows stacked at
	 * the header), so offering them as targets meant a drop aimed "below the
	 * folded folder" could land BETWEEN its hidden members — the header slid
	 * inside, and every member below it silently transferred to the moved
	 * folder and popped out under its open header. A gap between two hidden
	 * rows of the SAME folder is interior to that fold and never a target; the
	 * boundary between two adjacent folded folders stays valid.
	 */
	_gapVisible(rows, g) {
		const above = g > 0 ? rows[g - 1].el : null;
		const below = g < rows.length ? rows[g].el : null;
		if (!above || !below) return true;
		if (!above.classList.contains('sbf-hidden') || !below.classList.contains('sbf-hidden')) return true;
		return above.getAttribute('data-sbf-in') !== below.getAttribute('data-sbf-in');
	}

	_updateDragTarget(clientY) {
		const list = this._list();
		if (!list) return;
		const folder = this._folders.find((f) => f.id === this._dragId);
		const rows = this._liveRows(list, folder ? this._secSel(folder) : COLL_ROW_SEL);
		if (!rows.length) { this._dragGap = 0; return; }
		let best = null;
		let bestDist = Infinity;
		for (let g = 0; g <= rows.length; g += 1) {
			if (!this._gapVisible(rows, g)) continue;
			const d = Math.abs(clientY - this._gapY(rows, g));
			if (d < bestDist) { bestDist = d; best = g; }
		}
		if (best === null) { this._dragGap = null; return; }
		this._dragGap = best;
		const ref = (best < rows.length ? rows[best].el : rows[rows.length - 1].el).getBoundingClientRect();
		if (!this._dragLine) {
			this._dragLine = document.createElement('div');
			this._dragLine.className = 'sbf-line';
			document.body.appendChild(this._dragLine);
		}
		this._dragLine.style.left = ref.left + 'px';
		this._dragLine.style.width = ref.width + 'px';
		this._dragLine.style.top = (this._gapY(rows, best) - 1) + 'px';
	}



	_clearDragLine() {
		if (this._dragLine) { this._dragLine.remove(); this._dragLine = null; }
	}

	_cancelDrag() {
		const header = this._dragId ? this._headers.get(this._dragId) : null;
		if (header) header.classList.remove('sbf-lifted');
		this._dragId = null;
		this._dragGap = null;
		this._dragStart = null;
		document.body.classList.remove('sbf-dragging');
		this._clearDragLine();
		/* Swallow the click this cancelled drag would otherwise produce, but
		   only that one: leaving the flag set would deaden every later click on
		   the header. */
		this._movedWhilePressed = true;
		setTimeout(() => { this._movedWhilePressed = false; }, 0);
	}

	_onContextMenu(e) {
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (!target) return;
		const header = target.closest('.sbf-hdr');
		if (header) {
			e.preventDefault(); e.stopPropagation();
			const id = header.getAttribute('data-sbf-id');
			if (id) this._openMenu(id, header);
			return;
		}
		const row = target.closest(ROW_SEL);
		if (!row || !row.closest(LIST_SEL)) return;
		e.preventDefault(); e.stopPropagation();
		const sec = row.matches(PIN_ROW_SEL) ? 'pins' : undefined;
		const list = this._list();
		const rows = list ? this._liveRows(list, sec === 'pins' ? PIN_ROW_SEL : COLL_ROW_SEL) : [];
		const index = rows.findIndex((r) => r.el === row);
		if (index < 0) return;
		const pop = this._popup(row, 'menu', null);
		const add = (icon, label, fn) => {
			const item = document.createElement('div');
			item.className = 'sbf-row';
			item.innerHTML = '<span class="ti ' + icon + '"></span><span></span>';
			item.lastChild.textContent = label;
			item.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this._closePop(); fn(); });
			pop.appendChild(item);
		};
		add('ti-folder', 'New Folder Above', () => this._createFolder(index, true, sec));
		add('ti-folder', 'New Folder Below', () => this._createFolder(index + 1, true, sec));
		this._place(pop, row);
	}
}
