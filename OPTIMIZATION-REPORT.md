# LNReader Windows — Optimization Audit (2026-12-22)

Measured on v0.16.0. Exe 73 MB, installed 261 MB, app.asar 17 MB,
renderer JS 358 KB, CSS 21 KB, fonts 1.4 MB, main+core ~5,200 lines,
screens.tsx 3,487 lines (largest file).

## Done in v0.17.0
1. **Global CSS transition removed** — `* { transition: ... }` forced style
   recalculation on every element (thousands of chapter rows). Scoped to
   containers/rows/cards only. Biggest smoothness win.
2. **Chapter list incremental rendering** — "Show all" rendered 3,277 DOM
   rows at once (Shadow Slave). Now +400 per click.
3. **Polling pauses when window hidden** — download queue/state pollers
   (700 ms / 1 s / 2 s / 3 s) skip work while minimized/hidden.
4. **debug.log rotation** — was append-forever; now rotates at 1 MB.
5. **Settings writes skipped when unchanged** — no disk write for no-op sets.
6. **Spellcheck disabled** in main window (less RAM/CPU, no red squiggles).
7. **NovelCard memoized** — grids don't re-render every card on state change.
8. Earlier (v0.15): sql.js variants stripped (asar 50→17 MB), Chromium
   locales en/ar only (installed 332→261 MB), max compression, no white
   flash, DB save debounce 600 ms.

## Recommended next (bigger, in priority order)
1. **SQLite engine: sql.js → better-sqlite3 (native)** — every DB write
   currently re-exports the *entire* database file (debounced). With a
   large library (10k+ chapters) each save is MBs of I/O and blocks the
   main process. Native SQLite + WAL = incremental writes, faster queries,
   less RAM. Needs electron-rebuild/native prebuilds in packaging.
2. **Virtualize long lists** — chapter list, Plugins tab (389 items),
   global search results. Render only visible rows (windowing).
3. **Split screens.tsx (3,487 lines)** into per-screen modules + lazy-load
   Settings/Statistics/Discover/Reader chunks (React.lazy) — faster startup,
   easier maintenance.
4. **Cover image pipeline** — cache resized thumbnails on disk instead of
   decoding full-size covers in grids; `decoding="async"` everywhere.
5. **Plugin storage** — whole JSON file rewritten per `set()`; move to
   per-plugin files or SQLite table. Same for secrets file.
6. **Fonts → WOFF2 subsets** — 1.4 MB TTF → ~500 KB.
7. **Reader** — progress save already debounced; TTS/search operate on full
   DOM (fine); consider `content-visibility: auto` for chapter segments.
8. **Long-term health** — auto-update (electron-updater + signed builds),
   crash reporting opt-in, DB backup rotation before restore/migration,
   log rotation done, dependency updates, E2E smoke test on Windows,
   code-signing to remove SmartScreen warnings.
9. **Tauri/Rust** — the structural fix for size/RAM (73 MB → ~20 MB,
   RAM 300 MB → ~100 MB). Plugin JS engine (QuickJS) + cheerio +
   Cloudflare-in-WebView2 are the risks; proof-of-concept first.

## Not worth it
- Micro-optimizing plugin fetch/parse (network-bound).
- Removing reader fonts/themes (user-facing value, small size).
- Hand-rolling a bundler config beyond Vite defaults (already minified).
