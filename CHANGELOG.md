Changelog

# 2.5.2
- Number-pin presets can now optionally hide pins whose value is below zero. Hidden pins remain interactive and retain the layout/hitbox size of the value `0`, so they can be increased again with the mouse wheel.
- Number pins can now be copied and pasted through the existing map pin clipboard.
- Responsive maps now respect floated Obsidian callouts such as right-aligned infoboxes instead of rendering underneath them.

# 2.5.1
- Fixed lint violations in collection and marker rendering code, including dynamic colorized swap-pin mask styles.

# 2.5.0
- Swap-pin presets can now optionally use a color palette. Colorized swap pins use the alpha mask of transparent PNG, WebP or SVG frame assets and receive an individual color when placed. New pins prefer colors not yet used by the same preset on the current map; a placed pin can also be recolored manually from its context menu.
- Added a preference for text-pin state selection menus. By default, states are listed directly in a text pin's context menu; enable the submenu preference to group them under “Select state”. Hold Alt while right-clicking to temporarily use the submenu.
- Text-pin state menus now show only the available states when the direct-state-menu preference is active. Use Alt while right-clicking, or enable the submenu preference, to access the full marker-management menu.
- Copying and pasting a colorized swap pin now assigns the pasted pin the next available palette color instead of duplicating the original pin color.
- Text-pin states can now define optional note links and tooltips. Clicking a state pin opens its state-specific link; hovering a linked state opens the normal Obsidian preview popover, while an optional state tooltip can provide additional short information.
- Fixed number-pin wheel input using unintended double steps on common mouse wheels. Number-pin values now also snap reliably to their configured step grid, preventing leftover fractional values after changing a preset step.
- Dice pins can now contain multiple dice frames. Each frame has its own icon and dice formula; left-click rolls the visible frame, while right-click switches to the next frame. Hold Alt while right-clicking for the dice-pin management menu.
- Marker layers can now be added directly from the map context menu. The new dialog accepts one layer name per line, making it possible to create several layers in one step.
- Swap pins, number pins, dice pins and switch pins can now be moved directly to another marker layer from their context menus. Text pins use the same shared layer-selection menu.
- Text-pin states can now optionally be assigned to named sections. State selection menus render section headings and separators, making larger presets such as character-sheet injury or condition lists easier to navigate.
- Text-pin state sections can now define an optional text-color override. A text pin uses its section color whenever its active state belongs to that section, making status groups such as damaged, permanently reduced or repaired immediately visible on character sheets.
- Text-pin state fields now use a compact three-column layout: optional note link and tooltip are placed below state name and section, while the multi-line map text field spans the full height.

# 2.4.0
- Text-layer code was separated further into layout, rendering and controller modules. `MapInstance` now initializes the text-layer controller through a narrow host interface instead of retaining stale duplicate text-box implementations.
- Added collection-based text pins. Text pins support multi-line state presets, configurable DOM text styling, optional HUD placement, sticker-like map scaling, direct state selection via the marker context menu, preset editing from placed pins, and map-package export/import.
- Added collection-based number pins for character sheets. Number-pin presets support initial values, optional minimum/maximum ranges, wheel step sizes, HUD/sticker defaults and the full text-pin visual style. Click a placed number pin to activate it, then scroll over it to change its value; fast wheel movement applies multiple steps and Shift scroll changes values ten times faster.
- Added a configurable vault folder for generated SVG pattern-fill assets used by drawings. New and regenerated striped, cross and wavy fills no longer require `ZoomMap/draw-overlays` in the vault root.
- Map marker, sticker and zoom-control visuals now opt out of theme-level image dimming without using CSS `!important`, fixing reduced marker opacity in themes such as Minimal.
- Added a per-map Player Screen marker visibility mode. Marker layers selected for the Player Screen can now optionally reveal all their markers immediately, while the existing manual per-marker reveal workflow remains available.
- Player Screen marker layers now have independent per-layer **Active** and **Visible** states. Active layers are included on the Player Screen; visible layers reveal all their markers immediately. Active-but-not-visible layers retain manual per-marker reveal behavior, allowing hidden, manually revealed and fully revealed marker layers to coexist on the same map.

# 2.3.0
- Maps gained a per-map zoom lock in the context menu. When enabled, wheel zoom, double-click zoom, pinch zoom and zoom HUD buttons are disabled, while mouse-wheel input is released so embedded or small maps no longer prevent scrolling through the surrounding Markdown note.
- Map context menus were moved into a dedicated menu session module. Temporary document listeners for outside clicks, right clicks and Escape are now removed immediately when a menu closes instead of accumulating for the lifetime of an open map.
- Hex grids can now optionally drive ruler measurements. Configure a distance per hex (for example, 6 mi), select the grid in the Measure menu, and clicks anywhere inside a hex snap to its center for exact hex-to-hex crawl distances. Grid-based measurements also feed travel-time calculations without requiring pixel-scale calibration.
- Measurement routes are also rendered through the centers of adjacent hexes instead of as a misleading straight-line shortcut between distant cells.
- Pins placed through collection menus (`Pins (base)` and `Pins (global)`) now respect the global “scale like sticker by default” preference.
- Always-visible marker labels now fall back to their linked note when Tooltip is empty. The fallback order is explicit tooltip text, Obsidian link alias, then the linked note filename.

# 2.2.8
- Text boxes now use a clearer click-start / click-finish workflow instead of requiring drag input, matching normal drawing behavior. Drawing-region context menus now provide direct access to the normal map context menu, so large interactive regions no longer block pin placement and other map actions.

# 2.2.6
- Player Screen output now respects a changed global second-screen folder even when a map still contains older saved output paths, preventing obsolete ZoomMap folders from being recreated in the vault root.

# 2.2.5
- Edit view was compacted with grouped label-above controls for rendering, zoom, responsive layout, sizing and viewport-frame insets. TTRPG Tools - Controls now provides active-map frame movement actions: left-click nudges the viewport inside its frame by 1 px and right-click nudges it by 5 px.

# 2.2.4
- Settings layout compatibility improved: description-below settings no longer rely on CSS display: contents, avoiding partial Obsidian 1.11.4 support warnings while retaining the responsive controls-and-description layout.

# 2.2.3
- Settings layout was refined for smaller windows and mobile: selected controls now wrap cleanly instead of squeezing descriptions into narrow columns, library and SVG-source descriptions can appear below their controls, hover popover size inputs are compact, and icon-library number fields/gaps were reduced to fit standard settings widths more reliably.

# 2.2.2
- Settings compatibility was updated for Obsidian 1.13: the existing tabbed Maps settings UI now runs through the declarative settings API, supports settings-search keywords, and refreshes through update() instead of deprecated display() calls without changing the available settings features.

# 2.2.1
- 2.2.1 Settings were reorganized into tabbed sections for faster navigation: General, Travel, Collections, SVG icons, Image icons and Preferences. Travel rules and preferences are now available directly from their dedicated settings sections instead of requiring separate navigation through the long settings page.

# 2.2.0
- 2.2.0 Drawing clicks now take precedence over marker and interactive-region links, so polygon, rectangle, circle and polyline points can be placed directly on pins or linked drawing regions without opening notes. Pins and stickers now support a persistent copy/paste clipboard: after copying, right-click offers Paste or Cancel until the clipboard is cleared.

# 2.1.17
- Support for TTRPG Tools - Controls added

# 2.1.16
- TypeScript cleanup: removed an unnecessary PingPreset type assertion from the party-pin fallback preset.

# 2.1.14
- SVG outline preview/save now reapplies the stored foreground color after rebuilding base and outline layers, with inline priority over stale SVG CSS rules, so the main icon color is preserved reliably.

# 2.1.13
- SVG outline editing now receives the current icon SVG and foreground-color snapshot explicitly, so its preview and saved result preserve a newly selected main icon color instead of restoring an older color.

# 2.1.12
- SVG icon color changes now finish before the SVG outline editor opens, preventing the outline modal from previewing and saving an outdated icon color over a freshly selected foreground color.

# 2.1.11
- SVG icon recoloring with attached bases was fixed: color detection now reads only the foreground icon instead of base/outline colors, and recoloring also updates nested SVG groups so selected colors persist correctly after restarting Obsidian.

# 2.1.10
- Obsidian review cleanup: DOM and SVG creation now uses Obsidian element helpers where applicable, unnecessary TypeScript assertions were removed, and map-package clone/cache helpers were tightened for safer typed code.

# 2.1.7
- SVG marker recoloring now correctly targets the foreground icon when an SVG base is attached, and the SVG outline editor gained a live preview for base shape, outline, offsets and shadow settings.

# 2.1.6
- Obsidian 1.13.4 development compatibility was refreshed, SVG icon color/outline updates now discard stale queued updates and immediately refresh open maps, SVG search now continues loading all matching icons while scrolling, marker-link search also matches note aliases, image interpolation modes (auto, pixelated, crisp edges) were added to Edit view, and Reset view now restores a saved default view when available.

# 2.1.3
- Review hardening pass: cross-window safe Element checks were aligned for popout compatibility, zip download switched from global document to activeDocument, and fflate zip/unzip + UTF-8 conversions now run through stricter typed wrappers to reduce automated review warnings.

# 2.1.2
- Export/import switched to a lighter zip backend to avoid review-blocking dynamic script injection signatures, popout-safe window/document handling was cleaned up, and cross-window element checks were hardened to reduce automated review warnings.

# 2.1.1
- Export/import got recursive linked-note packaging upgrades with explicit export toggles for note chains plus optional media bundling for images, videos, PDFs and audio referenced inside those notes, and imported note links/media paths are now rewritten more reliably to their new vault locations.

# 2.1.0
- Drawing region interaction got a new hover-preview toggle, so links can stay clickable without opening a popover preview, while the stable drawing hitbox preview behavior remains available when wanted.

# 2.0.9
- Hitbox for drawings to create stable popover previews.

# 2.0.8
- Drawings invisible mode for regions with tooltips or attached links.

# 2.0.7
- Import/export audit upgrades: linked notes are now collected recursively and rewritten to the new vault structure on import, summary/export preparation now shares one code path for consistent counts, viewport-frame import remapping became clearer, JSON vault writes were aligned with the normal vault APIs, and import now plans paths first with rollback cleanup to avoid half-finished package imports.

# 2.0.6
- Build and lint stability improved: safer map package parsing/export helpers were tightened, marker rendering fixes resolved per-marker size/shadow integration issues, and mobile double-tap handling was hardened for cleaner TypeScript checks.

# 2.0.5
- Import/export workflow polished further with folder-picker groundwork, mobile double-tap interaction got usability upgrades, text box editing/navigation became smoother, pins gained per-marker size overrides, and SVG-based pin visuals got optional shadow support improvements.

# 2.0.4
- Map tool added to work with TTRPG Tools - Player Screen. It is now possible to Play around with a live fog of war on the player screen.
