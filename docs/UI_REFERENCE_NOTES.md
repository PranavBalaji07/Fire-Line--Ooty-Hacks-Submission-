# UI Reference Notes — Ember Atlas

## Reference material check

No external screenshots or reference design images were provided with this task. Accordingly, the visual overhaul follows the **Ember Atlas** art direction specified in the overhaul brief.

## Art direction breakdown

| Dimension | Specification | Rationale |
|---|---|---|
| Mood | Scientific observatory for wildfire intelligence; calm, dense, precise | Replaces generic slate cards with an instrument aesthetic suited to incident command and technical review |
| Palette (dark primary) | Deep ink-charcoal ground (`#090b0f`), layered charcoal-glass panels (`#11141c` at 72% alpha), warm ember (`#f26a2e`) used sparingly for active fire and primary actions, cool steel-blue (`#4ea1d9`) for Strategy A / water suppression, muted violet (`#9b82f3`) for forecast and uncertainty, teal (`#38b8a6`) for positive/contained deltas | Colour-blind safe blue-vs-orange primary contrast; every semantic state also carries a distinct glyph shape or stroke pattern |
| Palette (high-contrast) | Pure black ground (`#000000`), `#0c0e13` panels, `#ffffff` primary text, high-contrast hairline borders, brightened orange/cyan/violet | Ensures crisp legibility under bright projection or low-vision conditions (WCAG AA/AAA) |
| Surfaces | Layered glass (`backdrop-filter: blur(14px)`), `1px` hairline border with faint inner top specular highlight, subtle inline film-grain overlay (2.5% opacity) | Establishes depth without neon glow overload or heavy drop shadows |
| Topography motif | Real marching-squares elevation contours derived from `/api/world` elevation data | Connects visual texture directly to the loaded terrain instead of decorative filler |
| Type scale | Strict scale: `11 / 12 / 13 / 15 / 18 / 24 / 36 / 56 px`; tabular numerals (`.tnum`) on every changing readout; generous tracking on uppercase `11px` labels | Tight typographic rhythm with zero layout jitter during 60 fps playback |
| Iconography | Custom in-house 20 px grid line-icon set, `1.5 px` stroke, rounded caps and joins; zero emojis anywhere | Single coherent stroke weight; zero external icon font or CDN requests |
| Motion cues | Durations `90 / 160 / 260 / 480 / 800 ms`; spring presets `soft / snappy / heavy`; compositor-only (`transform`, `opacity`) | Calm, weighted scientific-instrument feel; strictly disabled under `prefers-reduced-motion` or `Reduce effects` |
| Panel patterns | Resizable/rearrangeable dockable panels (map, timeline, charts, decisions, units) saved in `localStorage`; presenter mode enlarges typography and hides editing controls | Supports both deep inspection and five-minute hackathon demo projection |
| Honesty cues | Persistent `SYNTHETIC DATA` / `REAL DATA` badge in header; stamped on every chart, table, and PNG/CSV/Markdown export; explicit visual distinction between precomputed replays and live runs | Prevents dry-run outputs from being mistaken for real-world predictions |
