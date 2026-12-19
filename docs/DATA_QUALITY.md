# Data Quality Report

> **STATUS: SYNTHETIC DRY-RUN ONLY (Phase C pending real dataset arrival in `data/raw/`).**

When the organisers' core dataset arrives in `data/raw/`, `python/fireline_data/` (`ingest.py` → `clean.py` → `grid.py` → `features.py` → `build_training_table.py`) will populate this document and `reports/data_quality.json` with exact before/after counts per dataset (duplicates removed, outliers flagged, values imputed, missing rates).

## Current synthetic dry-run summary (`reports/data_quality.json`)

| Dataset | Rows before | Rows after | Missing before | Missing after | Duplicates removed | Outliers flagged | Values imputed |
|---|---:|---:|---:|---:|---:|---:|---:|
| `training_table.parquet` (synthetic 40-day × 64×64) | 163,840 | 163,840 | 3,315 (2.0% injected in `rh`) | 3,315* | 0 | 0 | 0* |

\* The verbatim PART 2 training kit (`train_ignition.py`) imputes missing values inside its logistic baseline pipeline (`SimpleImputer(strategy="median")`) while LightGBM handles NaNs natively; `export_world.py` applies median fill inside the `(64, 64, F)` snapshot cube before calling `predict_risk_map()`. No rows are dropped silently.

## World contract checks (enforced in both Python and TypeScript)

- `schema_version === 1`, `grid === 64`, `cell_m === 100`, `dt_min === 10`.
- All 7 layers (`elevation`, `fuel_type`, `fuel_load`, `flammability`, `value`, `risk`, `non_burnable`) have length 4,096 with zero NaN/Inf.
- `fuel_load`, `flammability`, `risk` strictly in `[0, 1]`; `fuel_type` integers in `0..4`; `non_burnable` in `{0, 1}`.
- Every base lies on burnable ground (`fuel_type !== 0`).
- Terrain derivatives (`slope`, `aspect`, `tan`) recomputed in TypeScript with verified antisymmetry.
- Export is byte-deterministic: running `export_world.py` twice on identical inputs produces byte-identical `world.json` and `weather.json` (verified in `python/tests/test_pipeline.py`).
