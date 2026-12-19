# Data audit

## Result of Phase 0 inspection

| Item | Finding |
|---|---|
| `data/raw/` | **Does not exist / empty.** No core dataset (terrain, vegetation, weather, historical fires) was supplied. |
| `data/supplementary/` | Not present. No FIRMS, ERA5, WorldCover, DEM, OSM or NDWS data was fetched (the core pipeline must not download anything). |
| Dataset specification (brief §9) | Placeholder `[PASTE DATASET SPECIFICATION HERE]` was never filled in. |

Per the brief ("Never fabricate data … do not invent data for anything beyond the dry run") no dataset was invented or presented as real. Instead, the platform runs on a **clearly-labelled synthetic world** so that the simulator, forecaster, dispatcher and statistics can be built, tested and compared end to end.

## The synthetic world (`src/lib/fireline/world.ts`)

| Layer | How it is generated | Unit / range |
|---|---|---|
| elevation | 4-octave seeded value noise, scaled 400–1050 m; lowest 3.5 % = water, top 1.5 % = bare rock (both non-burnable) | m |
| slope, aspect | central differences of elevation over 100 m | deg, 0–60 / 0–360 |
| fuel type | thresholds on a second noise field: grass / shrub / forest; 3 fixed settlements; 2 fixed bases | class 0–4 |
| fuel load, flammability | per-type base × noise | 0–1 |
| value at risk | 10 in settlements, 0.1–0.5 elsewhere (fuel-load proxy) | relative |
| risk index | flammability × (0.6+0.4·load) × (1+slope/45), normalised | 0–1 (heuristic, not ML) |
| weather | scenario-defined: wind speed/direction (with ramped shifts), temperature, RH; fuel moisture derived from RH and temperature | m/s, deg, °C, % |

Automatic checks (run in `scripts/selftest.ts` and shown in the dashboard "Data, method & limits" tab): no NaN/Inf in any layer, slope/aspect/flammability/risk ranges valid, bases on burnable ground, slope table antisymmetry.

## Current status after Phase A–B (synthetic dry-run wired end-to-end)

The Python pipeline (`python/fireline_data/` + verbatim PART 2 training kit) and deterministic world-contract exporter (`data/export/{world,weather}.json`) are now implemented and tested on a **synthetic 40-day × 64×64 dry-run table** (`meta.source = "synthetic"`, `meta.risk_source = "model"`). `data/raw/` is still absent, so **Phase C (real-data audit and ingestion) remains pending**. No synthetic numbers are presented as real.

## What a real-data audit will need (Phase C, pending)
Per dataset: format, CRS, resolution, units, time span, missing rate, duplicates, outliers; mapping to the 64×64 / 100 m / 10-min grid (area-weighted means for continuous layers, mode for categorical, linear/circular time interpolation + flagged forward fill for weather); imputation flags; manifest with checksums; and before/after counts written to `reports/data_quality.json` and `docs/DATA_QUALITY.md`.
