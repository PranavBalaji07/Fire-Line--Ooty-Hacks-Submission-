# Fireline UI Guide (Ember Atlas)

Fireline runs fully offline (no CDN, no web fonts, no external images, no database required) using Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, hand-written HTML5 Canvas maps, and hand-written SVG charts. The interface contains zero emojis and uses a single `20 x 20` line-icon SVG set (`src/components/ui/icons.tsx`).

## Tabs and routes

- **Overview (`#overview`)**: Hero card with marching-squares elevation contours derived from the active world and a pooled wind-drifting ember particle trail, spotlight KPI grid, Baseline vs Optimised bar chart, active world provenance (region, hashes, timestamps), pipeline status strip, and **Run demo** button launching the 5-step guided tour.
- **Simulation (`#sim`)**: Synchronised A (steel blue) vs B (ember orange) DPR-scaled canvas maps with offscreen static-layer caching, swipe comparison mode, wind particles bending around the cursor, heat-shimmer bloom on high quality tier, forecast burn-probability layer with ensemble-uncertainty hatch (`CV > 0.35`), arrival-time isochrones (`30m`, `1h`, `2h`), 8 outgoing real spread-probability arrows (`/api/cell-spread`), hover unit route trace, minimap viewport box, right-click / keyboard context menu, timeline scrubber with lazy 64x64 preview thumbnail and magnetic event snapping, draggable/reorderable dock panels persisted in `localStorage` (`DockLayout`), Decision intelligence cards, cell physics inspector, and What-if ghost perimeter overlay.
- **Results (`#results`)**: Paired statistical evaluation dashboard with baseline selector (`front` / `greedy` / `front_prio`), Forest plot with 95% bootstrap CIs, Holm-Bonferroni `p adj` badges, per-scenario small multiples, ablation breakdown with candid null-result callouts (ensemble & firebreaks), multi-terrain robustness heat-map, PNG/CSV/Markdown exports, and print-to-PDF layout.
- **Method & data (`#method`)**: Collapsible sections with on-this-page navigation covering data provenance + SHA-256 hashes, data-quality before/after audit, LightGBM model report v2 (ROC-AUC, PR-AUC, calibrated Brier with 95% CIs, native SVG calibration curve, precision-recall curve, split-gain importance, interactive SHAP beeswarm from `reports/shap_sample.json`, plus saved matplotlib PNG companions), calibration/validation report, physics/dispatch summary, and honest limitations.
- **Style guide (`/styleguide`)**: Hidden living reference page displaying Ember Atlas tokens, themes, motion presets, typography scale, icon set, and interactive primitives.

## Themes, effects, and quality tiers

- **Theme toggle** in the header switches between `dark` (primary Ember Atlas) and `high-contrast` (black ground, elevated borders, zero blur).
- **Effects toggle** (`Reduce effects`) disables custom cursor, magnetic pull, spotlight, 3D tilt, parallax, ember/wind particles, film grain, blur, and spring motion. System `prefers-reduced-motion: reduce` activates this automatically.
- **Quality tier selector** (`Q: high | medium | low | auto`) defaults to `auto` and downgrades automatically when the 95th-percentile frame time exceeds `24 ms` for two consecutive seconds.

## Controls & keyboard parity

| Shortcut / Gesture | Action |
|---|---|
| `Ctrl+K` / `Cmd+K` | Open command palette (run, switch scenario/strategy, toggle layers, jump to tab, tour, presenter) |
| `?` | Keyboard shortcuts modal |
| `Space` | Play / pause simulation |
| `Left` / `Right` | Step playback +/-1 (or navigate tabs / guided tour) |
| `[` / `]` | Decrease / increase playback speed (`0.5x`, `1x`, `2x`, `4x`) |
| `L` | Toggle map layers & opacity panel (persisted in `localStorage`) |
| `1` / `2` | Focus strategy A or B panel |
| Map `Arrow` keys | Move cell selection cursor across the 64x64 grid |
| Map `+` / `-` / `0` (or scroll / double-click) | Zoom in, zoom out, or reset zoom toward cursor |
| Map `Shift+Drag` | Rubber-band measure tool (metres + engine/crew travel steps) |
| Map `Enter` / `Space` | Inspect cell or set ignition when pick mode is active |
| Map `Shift+F10` / `ContextMenu` (or right-click) | Open cell context menu (set ignition, inspect, copy coordinates) |
| Timeline `Shift+Drag` | Bypass magnetic event snapping while scrubbing |
| Dock panel Move Up / Down | Keyboard-reorder Simulation panels (persisted in `localStorage`) |
| `Esc` | Close open modal, command palette, tour, context menu, or ignition pick mode |

## Presenter mode & exports

- Toggle **Presenter** in the header to enlarge typography and hide sidebar/editing controls during live demos.
- Every chart exports client-side to **PNG** and **CSV**, automatically stamping **SYNTHETIC DATA** whenever `source !== "real"`.
- On **Results**, click **Copy as Markdown** to copy the headline table with its data-source notice, or **Print / PDF** for clean print output.

## Visual honesty

Every number on screen is read from `/api/*` or `reports/`. No hardcoded metrics or placeholder charts exist. `reports/shap_sample.json` contains a global holdout sample (240 rows, top 9 features, no spatial coordinates or identifiers); per-cell map inspection shows exact multiplicative physics CA factors rather than fabricated per-cell SHAP values.
