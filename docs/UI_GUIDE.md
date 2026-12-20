# Fireline UI Guide

Fireline runs fully offline (no CDN, no web fonts, no external images, no database required) using Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, hand-written HTML5 Canvas maps, and hand-written SVG charts.

## Tabs (URL hash persisted)

- **Overview (`#overview`)**: One-screen mission-control summary with KPI cards (live run or stored `default` evaluation), Baseline vs Optimised bar chart, active world provenance (region, hashes, timestamps), pipeline status strip, and **Run demo** button launching the 5-step guided tour.
- **Simulation (`#sim`)**: Synchronised A (blue) vs B (orange) DPR-scaled canvas maps with offscreen static-layer caching, swipe comparison mode, wind arrows, compass rose, 500 m scale bar, forecast burn-probability overlay, arrival-time isochrones (`30m`, `1h`, `2h`), live telemetry charts, unit Gantt timeline, Decision intelligence cards (with mini map crops & counterfactual `D0 → Da` bars), cell physics inspector, and What-if ghost perimeter overlay.
- **Results (`#results`)**: Paired statistical evaluation dashboard with baseline selector (`front` / `greedy` / `front_prio`), Forest plot with 95% bootstrap CIs, Holm-Bonferroni `p adj` badges, per-scenario bar charts, ablation breakdown with candid null-result callouts (ensemble & firebreaks), multi-terrain robustness heat-map, PNG/CSV/Markdown exports, and print-to-PDF layout.
- **Method & data (`#method`)**: Collapsible sections with on-this-page navigation covering data provenance + SHA-256 hashes, data-quality before/after audit, LightGBM model report (ROC-AUC, PR-AUC, calibrated Brier with CIs + gallery with plain-language captions), calibration/validation report, physics/dispatch summary, and honest limitations.

## Controls & shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` / `Cmd+K` | Open command palette (run, switch scenario/strategy, toggle layers, jump to tab, tour, presenter) |
| `?` | Keyboard shortcuts modal |
| `Space` | Play / pause simulation |
| `←` / `→` | Step playback ±1 (or navigate tabs / guided tour) |
| `[` / `]` | Decrease / increase playback speed (`0.5×`, `1×`, `2×`, `4×`) |
| `L` | Toggle map layers & opacity panel (persisted in `localStorage`) |
| `1` / `2` | Focus strategy A or B panel |
| `Esc` | Close open modal, command palette, tour, or ignition pick mode |

## Presenter mode & exports

- Toggle **Presenter** in the header to enlarge typography and hide sidebar/editing controls during live demos.
- Every chart exports client-side to **PNG** and **CSV**, automatically stamping **SYNTHETIC DATA** whenever `source !== "real"`.
- On **Results**, click **Copy as Markdown** to copy the headline table with its data-source notice, or **Print / PDF** for clean print output.

## Visual honesty & screenshots

Every number on screen is read from `/api/*` or `reports/`. No hardcoded metrics or placeholder charts exist. Per-cell SHAP is not fabricated because only global SHAP summary PNGs are exported; cell inspection shows exact multiplicative physics CA factors instead.
