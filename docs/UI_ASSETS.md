# UI Assets, Fonts, Dependencies and Licences

Fireline runs **100% offline** with strict Content Security Policy (`default-src 'self'`, `font-src 'self'`, `connect-src 'self'`). Zero external CDNs, analytics, remote images, or web fonts are loaded.

## Fonts

- **System UI sans stack** (`ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`) — 0 KB bundle overhead, guaranteed instant render and zero CLS offline across Windows, macOS, and Linux.
- **System monospace stack** (`ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`) — 0 KB bundle overhead, paired with `font-variant-numeric: tabular-nums` for crisp numeric alignment.
- No third-party font files were bundled or fetched; no external font licence obligations apply.

## Icons

- **In-house line-icon set** (`src/components/ui/icons.tsx`) — hand-drawn React SVG components on a `20 x 20` viewBox with `1.5 px` strokes.
- Licence: repository licence (authored directly for Fireline).
- Size: minimal inline JSX (~4 KB gzipped total, tree-shaken by Next.js/Turbopack).
- Replaces all emoji and Unicode dingbat glyphs across the interface.

## Surface textures & graphics

- **Film grain texture:** inline SVG `feTurbulence` data URI in `src/app/globals.css` (zero network fetch, < 300 bytes).
- **Elevation contours:** generated procedurally at runtime via marching squares from the active world's `layers.elevation` array (`src/components/ui/ContourBackdrop.tsx`).
- **Map overlays & heat shimmer:** HTML5 2D Canvas with optional WebGL2 fragment shader fallback-ready design and automatic quality-tier degradation.
- **Charts & beeswarm:** custom offline SVG charts rendered directly from API and `reports/` JSON data.

## Added runtime npm dependencies for UI overhaul

- **None added.** All pointer springs, magnetic offsets, spotlight surfaces, tilt cards, ripples, particles, contours, draggable dock layout, and charts are implemented in clean, zero-dependency TypeScript/React + CSS + Web Animations API / View Transitions API to stay well under the 400 KB gzipped initial JS budget.

## Saved static figures

- `reports/figures/*.png` served locally via `/api/reports/figures/*` (allowlisted static route, `no-store`).
