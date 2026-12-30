# Changelog

All notable changes to **PoEToolkit** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Opt-in death and map session tracking, a visual route editor with bundled templates, a route generator and a typed replay SDK.
- Opt-in Community Addons for local campaign routes, independent updates and rollback, plus an offline validator.
- **Path of Building (PoE 2) plugin (`pob`)**: headless upstream `PathOfBuilding-PoE2` Lua engine in an isolated worker, build import/export (codes, XML, `pobb.in`), clipboard upgrade deltas, passive tree overlay, and Next Passive Nodes HUD, with a GitHub Releases runtime updater and a bundled offline snapshot.
- PoB runtime updater hardening: one update operation at a time; conditional `If-None-Match` release checks with rate-limit reporting and request timeouts; downloads streamed to disk with a stall timeout, byte cap, and final-host allowlist; asynchronous extraction off the Main thread's critical path with per-entry/total size caps and CRC-32 checks; every extracted file verified against upstream `manifest.xml` SHA-1s; commit SHA recorded per version (SQLite schema v3); Windows-safe swaps that retry `EPERM`/`EBUSY` renames and never delete the live runtime; stale work folders swept at startup; rollback that keeps the previous version when the target fails to start.
- PoB Lua engine: requests run one at a time with timeouts measured from dispatch, a worker that hangs, crashes or runs out of memory is recycled instead of wedging the engine, hover previews are coalesced latest-wins, and workers run with V8 heap limits and a 1 GB limit for the memory that Lua itself uses.
- Passive tree edits are incremental (`PobPassiveTreeEdit`, `applyPobPassiveTreeEdit`): rapid clicks compose instead of overwriting each other, the tree updates optimistically, and recalculation runs in the background without storing stale summaries.
- Decompression limits for PoB share codes, imported XML/files, and Lua-side inflation (`POB_SHARE_CODE_MAX_CHARS`, `POB_XML_MAX_BYTES`).
- Plugin contract: `PluginManifest.secondaryHotkeys` (with `opensFullViewportOverlay`), `RendererPluginDescriptor.FullViewportOverlayComponent`, and `RendererPluginDescriptor.ItemInsightComponent` rendered by `<PluginItemInsights>` inside each contributor's own error boundary.
- PoB passive tree artwork from upstream releases: node icons, allocation-state frames, and ascendancy portraits are drawn from the WebP sheets in `src/TreeData/<tree>/` (resolved through upstream `spriteCoords`), served to the renderer over a jailed `pob-asset://` protocol and loaded lazily (one portrait sheet at a time), with a per-node plain-shape fallback. Artwork updates with each runtime release; the bundled snapshot includes it, and an app update that ships a different bundle refreshes the extracted runtime.
- Artwork drift report (`buildPobTreeArtReport`) with stable issue codes, recorded on install and on first tree export, logged as `[POB] assets:report`, shown in Settings → Path of Building with **Copy artwork report**, and available via `pob:getArtReport`; runbook in `docs/guide/pob-upkeep.md`.
- PoB runtime updates stay hands-off: checks repeat about hourly while the app is open (at most every 6 hours, honoring GitHub rate limits); a release that fails manifest verification, the smoke calculation, or startup is remembered and skipped by automatic installs (a manual install retries it); a runtime that fails to boot falls back to the last verified one automatically; activating a version manually pins it (`pinnedRuntimeVersion`, shown in Settings with **Unpin**) so automatic installs and newer bundles never undo it.
- `scripts/pob-runtime-report.mjs` (headless smoke + artwork report for a snapshot) and the daily `pob-upstream-sync.yml` workflow, which re-pins the bundled release on new upstream releases and opens a pull request with the report (labelled `pob-upkeep:needs-agent` when it is not clean).
- The bundled offline PoB snapshot is a generated build artifact instead of a committed binary: `resources/pob-fallback.lock.json` pins the upstream tag and the SHA-256 of its file set, `npm run pob:bundle` / release builds generate `resources/pob-fallback.zip` from it and fail on any content mismatch, so upstream refreshes add about 1 KB to git history instead of 4–12 MB.

- **Developer documentation site** (Sphinx + Furo, MyST Markdown) published to GitHub Pages by `.github/workflows/docs.yml`: architecture overview, step-by-step plugin development guide, extending-the-host guide, and an API reference generated from TSDoc comments (TypeDoc → `docs/_ext/tsapi.py`) with configuration-schema tables, error codes, and hooks/events.
- `npm run docs` (strict `-W`, nitpicky) and `npm run docs:api`; the docs build fails when a public export lacks a TSDoc comment.
- Tested tutorial plugin in `docs/examples/session-tracker/` (type-checked by the docs build, run by `npm test`).
- Plugin system: `definePlugin()` / `defineRendererPlugin()` helpers, coded `PluginRegistryError` with `PLUGIN_ERROR_CODES` and `isPluginRegistryError()`, `lastErrorCode` on `PluginRuntimeSnapshot`, `resolveHotkeyBindings()` / `findPluginByHotkeyAction()`, `getBuiltinPluginManifest()`, and a `PLUGIN` log scope.
- Wiring tests (`plugins/builtins.test.ts`) that fail when a built-in plugin is missing its panel layout, size limits, or a consistent hotkey.
- `PluginManifest.trayLabel`: the tray menu now generates one entry per hotkey-owning plugin from its manifest (labels unchanged for the built-in plugins).
- `RendererPluginDescriptor.CalibrationOverlayComponent`: the host mounts a plugin's calibration surface (the Stash Rail calibrator) without naming the plugin.

### Changed
- `OverlayPanelId` and `ToolModuleId` derive from `BuiltinPluginId`; `PluginHotkeyAction`, `HotkeyAction`, and native-os `LogicalHotkeyAction` derive from `HotkeyConfigSchema`; `PanelLayoutsSchema` is built from `DEFAULT_PANEL_LAYOUTS`.
- The Electron Main process derives hotkey registration, plugin ownership checks, and hotkey-to-panel routing from plugin manifests instead of hard-coded IDs; Settings → Hotkeys / Panel Layouts rows are derived from renderer descriptors (`hotkeyLabel`, `layoutLabel`).
- Plugin lifecycle logs moved from the `APP` to the `PLUGIN` scope.
- The ~1,950-line Electron Main file is split into focused modules (`bootstrap.ts`, `context.ts`, `ipc/*`, `services/*`, `hotkeys.ts`, `tray.ts`, `bridge-events.ts`, `window.ts`, `settings-migrations.ts`, `diagnostics.ts`) that receive an explicit `MainContext` instead of module-level globals. IPC channel names and payloads are unchanged.
- Removed host special cases for `regex-builder` from the generic plugin IPC handlers, the renderer store, and `App.tsx`; its toggles are now read and written only through its plugin config, after a one-time migration (`appliedMigrations`) that copies the deprecated `vendorAutomation` / `stashSearch` values; vendor auto-open is declared with `PluginManifest.autoOpenTriggers` (`findAutoOpenTrigger`) and its dev-log event is now `plugin:auto-open` (was `vendor:auto-open`). Added `selectPluginConfig` and Vitest unit tests for the Main process.
- Every public API in `@poetoolkit/core`, `@poetoolkit/native-os`, and the desktop plugin surfaces now carries TSDoc.
- `ARCHITECTURE.md` and `docs/PLUGIN_API.md` moved into the docs site (`docs/guide/`); `AGENTS.md` rewritten as the agent map. The GitHub wiki is disabled in favor of the site.

### Fixed
- Hotkeys that open the overlay give it keyboard focus, so you can type right away.
- Moving the cursor quickly from one HUD widget to another no longer makes the second one ignore clicks.
- Hotkeys can use punctuation and Shift+number keys, and the recorder refuses keys that would never fire or would fire while you type. Holding Ctrl, Alt or Shift no longer shows a warning.
- Price checks and search pastes put a copied image or file back on the clipboard.
- Search text sent to the game is limited to the 250 characters its search box accepts, and two quick sends can no longer mix.
- macOS downloads have a valid local signature, so macOS no longer reports the app as damaged. They are not notarized: the first time, allow the app under System Settings, Privacy & Security.
- Release builds stop when the bundled Path of Building runtime cannot start or calculate.
- Checking for updates again keeps an installer that is already downloaded and verified, and a check that gets no answer stops after 20 seconds.
- The daily Path of Building job stops when the files behind an already pinned release changed, instead of accepting them.
- The app updater refuses an installer whose checksum is missing, keeps the checksum when an update check runs during a download, checks the file again before starting it, asks before installing from an unofficial repository, stays open when the installer cannot start, and restarts after a silent install.
- Beta updates are ordered by number, so `beta.10` counts as newer than `beta.9`.
- Linux packages build again; the executable is now named `poetoolkit`.
- A failed update check no longer postpones the next automatic check by four hours.
- Releases are built with a locked `electron-builder`, publish only after every platform's checksums are verified, must match the app version, and mark tags such as `v1.1.0-beta.1` as prereleases.
- The daily PoB sync no longer overwrites fixes that someone pushed to its pull request branch.
- PoB: a build that the Path of Building engine cannot load no longer breaks every later calculation until a restart, and a build it refuses shows an error instead of the numbers of the previous build.
- PoB migration guide: a plan uses the passive tree of its To Stage. **Queue Nodes to HUD** is off when the two stages use different tree versions, because the HUD cannot show those nodes.
- A crafted Path of Building share code, `pobb.in` link or item text can no longer freeze the app.
- PoB migration guide: **Queue Nodes to HUD** now queues nodes on the stage or build you are migrating from, so the HUD shows them. Your chosen stages and ticked steps no longer reset, the tree diff follows the selected To Stage, and it clears when the overlay closes.
- PoB builds: quick edits to skills, gems, config and notes no longer undo each other, creating a comparison build no longer replaces the one on screen, and character level and ascendancy save when you finish typing.
- PoB panel: a passive tree that fails to load shows the error with **Retry** instead of loading forever, failed snapshot actions show a message, and pasted item text and the new build form stay open when saving fails.
- Price check: a slow Trade2 result no longer appears under a different item, failed searches show a message, and listing details can be opened with the keyboard.
- Regex search: hand-edited presets load exactly as saved, and a preset that cannot be saved shows a message.
- Wiki: walkthroughs opened by a search can be closed, **Wiki Intro** falls back to the selected topic, and turning off inline Quick Read hides its buttons.
- Settings: the default regex target and wiki category apply when the last search was empty, the `Client.txt` path saves when you finish typing, clearing the update repository restores the default, an auto-detected stash account is no longer overwritten with an old value, and plugin cards list every permission.
- Installers now ship the bundled offline PoB runtime: `electron-builder.yml` resolved its `extraResources` paths from the wrong folder, so packaged builds silently left the snapshot out and needed a GitHub download on first launch.
- PoB passive tree: upstream mastery artwork placeholders (`isOnlyImage`) are no longer drawn as 435 allocatable phantom nodes, and pathing keeps the main tree and each ascendancy in separate point pools (main-tree clicks could previously path into an ascendancy).
- PoB level-up guidance ignores party members' level-ups from `Client.txt` (the player's character is `trackedCharacterName`, or learned from the first level-up matching the active build's class), and character names are no longer written to the dev log.
- The PoB clipboard observer only reads the clipboard while Path of Exile 2 is in front (or the interactive overlay is on it), never while the game is not running.
- Deleting a saved PoB build only removes `.build` files that PoEToolkit synced itself, from the folder it wrote them to. It could previously delete a file of the same name that you had saved in the game's `BuildPlanner` folder.
- **Create current profile** in the PoB migration guide keeps your target build active.
- A PoB runtime update interrupted while starting (for example by a calculation) is retried instead of being recorded as a rejected release.
- Starting PoEToolkit while it is already running shows the running copy instead of opening a second one with its own hotkeys and settings.
- PoEToolkit shows an error message when it cannot start. A damaged local database is set aside as `poetoolkit.corrupt-<time>.sqlite` and replaced, with settings restored from their JSON copy.
- Settings that fail validation are backed up, and only the invalid ones are reset to their defaults.
- The pathofexile.com sign-in window closes with a message when the page cannot be loaded, and web pages can no longer use the camera, microphone, location, or notifications.
- The Price Check hints and the **Tree Overlay** tooltip name the hotkey you have set instead of always the default one.
- Debug logs no longer contain your account name or the paths of the log and `Client.txt` files.
- Trade searches and stash sync respect every GGG rate-limit window and any active cooldown, so quick repeated price checks no longer risk a long lockout. When the wait is long, the price check shows the remaining time instead of hanging, and a stalled connection no longer blocks later requests.
- Prices no longer mix leagues when poe.ninja is unreachable after a league switch, a single failed poe.ninja category keeps its last known prices, and exchange rates are correct when poe.ninja lists prices in Divine or Chaos Orbs.
- Price estimates count only the modifiers the trade search could really filter by, and mark listing prices of stackable items as per unit.
- Regex builder: base names with parentheses (for example `Waystone (Tier 15)`) and minimum values or items of 1000 and more now match, and the bow, staff, ring, and body armour slot filters no longer pick up crossbows, quarterstaves, "Dualstring" bows, or `Armour:` lines. Presets saved earlier keep their old expression until saved again.
- Stash tabs that share a name keep their place in the tab order, and importing a stash file with such tabs no longer loses items.
- A community route card with an unusual ID such as `constructor` no longer hides all route cards.
- Plugins: disabling a plugin also disables plugins that depend on it indirectly, and Settings says when a plugin's invalid saved settings were reset.
- PoB calculations now follow the build's own settings, so DPS, EHP and attributes can change for existing builds:
  - Strength, Dexterity and Intelligence choices on passive nodes are imported from and exported to desktop PoB, and count in the results.
  - The enemy preset is always passed to the engine. `None` was calculated against a Pinnacle boss before; blank builds now really use a standard monster. Uber is kept, and a build that names no preset is shown as Pinnacle, as in desktop PoB.
  - Imported skill groups count in Full DPS only when their author ticked them. Import a saved build again to correct its total.
  - Custom modifiers and all config sets of an imported build are kept.
- Price checks and the PoB gear view read more item text: headers of unique, fractured, desecrated and crafted modifiers, `Requires: Level N` lines, negative roll ranges, and Fire, Cold and Lightning Damage, which now count in the weapon's DPS.
- Importing an in-game `.build` file that lists several items for one slot equips the highest-level one.
- Build sync and league detection find the game's folder when Windows Documents was moved, for example by OneDrive.
- A chosen browser that fails to start is reported instead of causing an unexpected error.
- Vendor dialogue opens the vendor search panel only in towns and hideouts, so an NPC or player speaking during a fight no longer takes focus from the game.
- Dragging or resizing from inside a panel and releasing outside it no longer closes the overlay.
- The Town Quick Bar shows in The Refuge, The Khari Bazaar and The Glade, and no longer in the Vastiri Outskirts.
- The Windows portable exe and the Linux tar.gz point to the release page for updates instead of installing a second copy, and an AppImage update replaces the AppImage you start.
- Clicking Install & Restart twice starts one installer, and old installers are deleted before the next download.
- The warning before installing from another repository always names the repository the file came from.
- macOS releases include the Intel (x64) build again.
- The app window now runs inside Chromium's sandbox, which limits the damage a flaw in the browser engine could do.
- One slow start of the Path of Building engine no longer switches you to an older version. It is tried again, and the app falls back only after three slow starts in a row.
- Changing the Path of Building repository after an update check no longer installs the update from the old repository.
- Network paths for `Client.txt` and the `BuildPlanner` folder must now be chosen with **Browse**. Paths you saved earlier keep working.
- Opening another player's profile in the sign-in window no longer saves that player as your account.
- Price check opens within about a second of reading the item, even when pathofexile.com is slow to answer.
- Debug logs no longer show the full file path when a file action you started fails.
- The app opens without waiting for Trade2 data to download, and a league change found during startup is no longer missed.
- Regex search: clicking a preset in the town Quick Bar while editing another one no longer lets **Update** overwrite the edited preset, and the message names the window the search was really sent to.
- The town Quick Bar and the Next Passive Nodes HUD stay hidden after you hide them, until you change zone or level up.
- PoB panel: deleting a build asks first, and restoring a snapshot saves your current build as a snapshot before replacing it.
- PoB panel: removing a skill group keeps your main skill, and clearing gear or marking a passive no longer reports success when it failed.
- PoB panel: switching builds quickly always shows the last one you picked, and the migration guide no longer keeps an ascendancy of another class.
- Zooming the passive tree no longer scrolls the panel around it, and screen readers announce the tree by name.
- Price check: changing the league clears the old listings and updates the links and estimate, and automatic search runs once per captured item instead of each time the overlay opens.
- Running from source: `npm run dev` works right after `npm install`. Its first start downloads Electron.
- Exporting a shared PoB build with an oversized item line to a `.build` file no longer freezes the app.
- Imported PoB builds keep the chosen skill mode, stages, weapon sets, gem corruption, Spectres and Beast companions, so their results match desktop PoB. Import a saved build again to restore them.
- PoB migration guide: comparing two stages now lists their gem and gear changes, and gems you changed in the PoB panel are used.
- Attribute choices on passive nodes are kept when an exported in-game `.build` file is imported again.
- Price check: Uniques that share a name, such as Grand Spectrum, show the price of their own base type, or no instant price when it is unknown.
- Price check: a hybrid modifier counts as one prefix or suffix, so the open affix count and grade are correct.
- Price check: items worth less than 0.05 Exalted no longer show a price of 0.
- Price check: unidentified Uniques are searched by base type, so the results cover every Unique on that base.
- Price check: flavour text of corrupted or priced Uniques is no longer listed as modifiers, catalyst quality is read, and modifiers marked "Unscalable Value" can be searched.
- Codex: campaign rewards no longer mention the removed Cruel difficulty, and the Valley of the Titans reward is up to date.
- Community Addons work when PoEToolkit is installed in a folder with `~`, `[` or `]` in its path.
- Changing the Path of Building repository now offers the new repository's build even when its version is the one you already run, and keeps your current build if the new one does not start.
- Settings you change while league prices are downloading no longer jump back to their old values in the app.
- PoB: saving two builds shortly after each other now syncs both to the game's `BuildPlanner` folder, not only the last one.
- Price checks during a stash sync no longer cause a GGG lockout: both count toward the same limit, and a price check does not wait behind the sync.
- Price checks, wiki links and PoB comparisons work for items your character cannot use. The game's warning line was read as the item's name.
- Exported in-game `.build` files no longer list Path of Building settings such as `Rune: Iron Rune` or `Catalyst: Flesh` as item modifiers, which could push out real ones.
- PoB builds: Magic and Normal items no longer show a property such as `Armour: 100` as their base type. Import a saved build again to correct it.
- PoB gear view and migration guide: Uniques imported from an in-game `.build` file show their current modifiers instead of an old version's.
- Switching league twice in quick succession no longer leaves the prices of the league you switched away from.
- Regex search: **Any Shield / Buckler** no longer highlights every item with Energy Shield, and **Any Body Armour** no longer highlights Armour modifiers on other items. Presets saved earlier keep their old expression until saved again.
- Price check: open affix slots are counted correctly for Rare jewels, and corrupted, mirrored or sanctified items show none.
- Price check: a search that finds nothing says so, instead of looking as if it never ran.
- Price check: the suggested minimum for a negative modifier no longer leaves out the item's own roll.
- PoB panel: build notes are saved when a hotkey opens another panel while you are typing.
- Syncing a PoB build no longer replaces a `.build` file that PoEToolkit did not write, such as the guide you imported it from. The build is saved as `<name> (PoEToolkit).build` instead.
- PoB: when a sync of several stages fails part way, deleting the build now also removes the files it had already written.
- PoB: `pobb.in` links that differ only in upper and lower case are no longer treated as the same build.
- The pathofexile.com sign-in window shows the address of the current site in its title.
- macOS: **Open Folder** in the PoB settings no longer starts an app when the `BuildPlanner` folder is set to one.
- A debug log file that cannot be written no longer causes an error message. Logging continues in the console.
- Passive tree: releasing a mouse press that began outside the tree no longer allocates or refunds passives.
- Settings: the overlay opacity slider reaches 100% and the 94% default, and goes down to 45%.
- Align Rail: stash rows can be marked Public with the keyboard (arrow keys to move, Space to toggle).
- Offline demo: **Auto-Detect** for the league or account no longer breaks the page or asks you to sign in.
- League detection reads only trade whispers and the game's own log lines, so a chat message such as "died in hardcore" no longer switches your league.
- Importing an in-game `.build` file no longer fails when an unknown Unique has a long note or an unknown gem has a long ID.
- PoB upgrade comparison: Talismans are no longer suggested for the off-hand slot, because they are two-handed.
- Stash sync: a lost connection part-way keeps the items already downloaded. A partial sync no longer replaces a stored one with more items, never counts as up to date, and shows a warning instead of a success message.
- PoB: changing the config, skills, stage or notes right after equipping an item no longer removes that item. Equipping also finishes without waiting for the calculation, and a message says when the calculation fails.
- PoB: error messages no longer start with "Error invoking remote method".
- PoB gear view: items with 0 quality no longer show a stray 0 next to the item level.
- Price check: the minimum DPS that **Exact Base** adds to weapon searches is shown.
- Wiki: the search box names the site that Enter opens.
- Regex search: the setting that clears the Stash Rail arrows now says that any zone change clears them.
- macOS: closing the window quits PoEToolkit instead of leaving it running in the Dock without a window.
- **Auto-Detect** for the stash account stops waiting after 10 seconds when pathofexile.com does not answer, and opens the sign-in window.
- Pop-ups opened from the pathofexile.com sign-in window also show the address of the current site in their title.
- The Path of Building engine uses much less memory in long sessions, and one that runs out of memory restarts instead of slowing down your computer.
- README: hotkeys are described correctly. They work in every program, not only in the game, and can be changed.
- Plugin guide: the tutorial plugin keeps timing zones while you play, and its number setting can be typed into.
- Price check and PoB gear view: `Twice Corrupted` items count as corrupted, so they are compared with other corrupted items, and `Twice Corrupted` and `Sanctified` are no longer listed as modifiers.
- PoB gear view: flavour text of a newly equipped Unique is no longer listed as modifiers. Equip an item again to correct it.
- Importing an in-game `.build` file without an ascendancy warns when its class is unclear, for example Shadow or Monk, instead of silently picking one.
- Linux: build sync, league detection and account detection use the game's folder inside Steam's Proton prefix. Builds synced earlier went to a folder that the game never reads, so sync them again.
- Prices and wiki searches no longer wait forever when poe.ninja or the wiki stops answering. Price categories that were not reached keep their last known prices.
- Regex search: a syntax error in a later search term is shown, instead of reporting no matches.
- Imported stash files: items marked as corrupted are found by searches for corrupted items.
- Price check: prices shown while poe.ninja is unreachable are called bundled reference prices instead of live ones.
- Plugins: a plugin that fails while being stopped at shutdown can still release its resources.
- Passive tree: a build made for an older tree version is drawn, planned and edited on that version, and switching to a build of another version loads the right tree.
- Regex search: a stash tab order you are typing is no longer reset when other settings change.
- PoB panel: a skill gem name typed while the build is saving is kept, and a name whose save failed comes back.
- PoB panel: **Import** and the other build buttons stay disabled until every running action has finished.
- Developer guides: only chat commands go through the chat command check. Pasted search text has its own check.

### Deprecated
- `BUILTIN_TOOL_MODULES` / `ToolModuleManifest` (unused by the host; read plugin manifests instead).
- `AppSettings.vendorAutomation` (`VendorAutomationConfigSchema`) and the `stashSearch` fields `showOverlayArrows`, `autoClearOnZoneLeave`, and `autoSyncOnStartup`: the `regex-builder` plugin config replaces them, and they are read only by the one-time settings migration.

## [1.0.0] — 2026-12-15

Official public open-source debut of **PoEToolkit** (MIT License) for Path of Exile 2.

### Added
- **Modular Plugin Architecture (`@poetoolkit/core` + Renderer Plugin Host)**:
  - Decoupled `PluginRegistry` with full lifecycle hooks (`onInit`, `onEnable`, `onDisable`, `onConfigChange`, `onDispose`), topological dependency resolution, cascade disabling, Zod-validated isolated per-plugin configuration, and fault isolation.
  - Migrated all three core features into standalone, runtime-toggleable plugins:
    1. **Marketplace & Price Checker** (`price-check`, `Ctrl+D`)
    2. **Stash & NPC Vendor Regex Search** (`regex-builder`, `Ctrl+R`)
    3. **Wiki, Boss & Guide Lookup** (`item-lookup`, `Ctrl+K`)
  - React `<PluginErrorBoundary>` wrapping every plugin panel, in-game HUD widget, and Settings tab.
- **Tabbed Settings UI**:
  - Dedicated **General & Plugins** tab featuring the master Installed Plugins manager (live enable/disable switches, permissions, hotkeys, and direct Configure links), overlay anchor presets & memorized sizes, click-to-rebind hotkeys, `Client.txt` watcher, GitHub Auto-Updater, Local SQLite Cache diagnostics, and About v1.0.0 card.
  - Dynamic per-plugin Settings tabs that appear and disappear automatically as plugins are toggled at runtime.
- **Custom Visual Identity & Multi-Platform Executable Icons**:
  - Vector-crafted obsidian-and-gold PoE 2 compass/diamond logo (`assets/icon.svg`) compiled into 1024×1024 PNG, 7-layer Windows `.ico` (16–256px), 7-layer macOS `.icns`, and Linux PNG icon sets via `npm run icons`.
  - Embedded across Windows NSIS Installer, Windows Portable `.exe`, macOS DMG/ZIP, Linux AppImage/tar.gz, application window chrome, system tray, UI header/About panel, and `README.md`.
- **Marketplace & Price Checker (`price-check`)**:
  - PoE 2 clipboard item parser (`Ctrl+Alt+C` with automatic `Ctrl+C` fallback), canonical base-type resolution against `/api/trade2/data/items`, `poe.ninja` live economy sync, expandable Trade2 listings with full Prefix/Suffix tier breakdowns (`P1–P10` / `S1–S10`), and outlier-trimmed Sell Price Estimator.
  - Automatic PoE 2 league detection via `poe2_production_Config.ini`, `Client.txt`, and GGG active league APIs.
- **Dual-Target Stash & NPC Vendor Regex Search (`regex-builder`)**:
  - 3-step visual Base Item + Stat + Preset regex builder respecting PoE 2's 250-character search limit.
  - Hover-clickable **Town & Vendor Quick Preset Bar** with self-healing OS cursor passthrough watchdog (`<80ms`) and automatic NPC vendor dialogue detection via `Client.txt`.
  - Click-through **Right-Side Stash Rail Indicators** supporting both Public and Non-Public stash tab layouts with visual calibration.
- **Wiki, Boss & Guide Lookup (`item-lookup`)**:
  - Offline Act 1–3 quest bonuses, boss guides, and mechanics codex paired with live `poe2wiki.net` MediaWiki search, inline Quick Read summaries, and multi-database launch buttons (PoE2 Wiki, PoE2DB, Maxroll, Mobalytics, Craft of Exile 2) with custom browser selection.
- **Core Infrastructure & Hardening**:
  - Zero-native-addon WAL-mode local SQLite persistence (`node:sqlite`) for settings, plugin configs, UI drafts, stash indexes, and TTL-guarded API caches.
  - Automated GitHub Releases Updater with HTTPS host allow-listing, path-traversal guards, and `SHA256SUMS.txt` integrity verification.
  - Cross-platform release packaging script (`scripts/build-release.mjs`) outputting standalone executables and merged `SHA256SUMS.txt`.
  - Structured developer action logger auto-enabled in `npm run dev` and auto-disabled in packaged/portable builds, with automatic secret/cookie redaction.
  - Electron `^39.8.10` frameless/transparent DWM hardening (eliminating the Windows white titlebar strip) and strict CSP / navigation / popup guards.
