# Data Audit - PS1 The Blackout: Wind Shift (`source: benchmark`, synthetic benchmark)

Generated directly from `data/raw/blackout/` (no values copied from prompt text).
Generated at: `2026-12-21T00:00:00Z`

## Written Problem Statement / Rubric Check

Official PS1 brief (supplied verbatim):

> Dataset & Operational Constraints: Utilise the supplied datasets with the original 64 x 64 grid, 100 m cell resolution and 10-minute simulation interval. Use the labelled CAL01 scenario for development; process BLIND01 and BLIND02 at the supplied checkpoints. At each checkpoint, only packets available by that simulation step may be used. The event step represents measurement time; the available step represents arrival time. Existing firefighting units and their operational constraints remain unchanged. Core execution must function offline. Forecast targets: For each cell and blind checkpoint, estimate the probability of active burning, cumulative affected state and new spread within 30 and 60 minutes. Newly affected means unaffected at the checkpoint and affected within the forecast horizon. Synthetic benchmark only.

No separate custom numeric scoring formula or threshold was supplied, so evaluation reports standard proper scoring rules (Log Loss, Brier score, Brier Skill Score) alongside ranking metrics (ROC-AUC, PR-AUC) on the candidate set (`burnable && !affected_now`).

## File Inventory & SHA-256 Hashes

| File | SHA-256 (first 16 hex) |
|---|---|
| `calibration_truth.csv` | `714e413e4e30ccad...` |
| `checkpoints.csv` | `822e009f9234b89c...` |
| `core_reference/historical_transitions.csv` | `6d9e1701bd7a789b...` |
| `core_reference/resources.csv` | `97c6b4686413ea65...` |
| `core_reference/terrain.csv` | `8429997840ac8ef9...` |
| `core_reference/weather.csv` | `0754c27a5d2428b8...` |
| `scenario_catalog.csv` | `540100748f91166c...` |
| `sensor_sources.csv` | `89c02ed44e4312fc...` |
| `thermal_packets.csv` | `1ab771d23b1eb62f...` |
| `weather_packets.csv` | `038e5ea616394e53...` |

## Measured Data-Quality Findings vs Prompt Reference

| Dataset | Issue | Measured (raw) | Cleaned / Flagged | Prompt ref | Note |
|---|---|---:|---:|---:|---|
| terrain | total rows -> unique cells | 4186 | 4096 | 4,186 -> 4,096 | 90 duplicated cells asserted identical |
| terrain | duplicates removed | 90 | kept 1 each | 90 cells / 180 rows | Exact match |
| terrain | elevation in ft | 186 | 180 unique | 186 | Multiplied by 0.3048; range [1482.14, 2343.32] m |
| terrain | fuel_density = -999 | 71 | 70 imputed | 71 | Land-cover median + boolean flag |
| terrain | fuel_moisture missing | 134 | 130 imputed | 134 | Land-cover median + boolean flag |
| terrain | land_cover == rock | 213 | 206 unique | 213 (206 unique) | Non-burnable; matches `burnable == 0`: `True` |
| core weather | duplicates / missing speed | 35 / 75 | 75 imputed | 35 / 75 | Mixed units: 815 km/h, 756 m/s |
| historical transitions | duplicates / missing moisture | 120 / 303 | 300 imputed | 120 / 303 | Positive rate: 0.1967 across 120 scenarios |
| weather packets | duplicates removed | 171 | 3916 rows kept | 171 | Content-based dedupe |
| weather packets | -999 sentinels (spd/dir/temp/rh) | 54 / 58 / 59 / 63 | masked NaN | 54 / 58 / 59 / 63 | Valid fields retained per packet |
| weather packets | wind_from_deg >= 360 / < 0 | 90 / 46 | rejected (not wrapped) | 90 / 46 | Corrupt angles masked to NaN |
| weather packets | wind speed > 40 m/s / < 0 non-sentinel | 82 / 45 | masked NaN | 82 / (not listed) | Mixed units: 2063 km/h, 2024 m/s |
| weather packets | humidity > 100 / < 0 | 56 / 41 | masked NaN | 56 / 41 | Masked to NaN |
| weather packets | any field missing/invalid | 1170 | 1113 (deduped) | 871 | Includes 674 NaN rows + 45 negative wind speeds (valid sibling fields kept) |
| weather packets | latency (steps) | med 1.0 / p90 5.0 / max 12 | enforced `available_step <= c` | med 1 / p90 5 / max 12 | No leakage allowed |
| thermal packets | duplicates removed | 1354 | 54167 valid kept | 1,354 | Content-based dedupe |
| thermal packets | -999 / NaN / other negative | 2102 / 1977 / 364 | dropped | 2,102 / 1,977 / 364 | Corrupt readings removed |
| thermal packets | over range (frac > 1 / pct > 100) | 349 / 353 | dropped | 349 / 353 | Corrupt readings removed |
| thermal packets | units (fraction / pct) | 32755 / 27778 | normalised to [0, 1] | 32,755 / 27,778 | pct divided by 100 |
| thermal packets | latency (steps) | med 2.0 / p90 6.0 / max 12 | enforced `available_step <= c` | med 2 / p90 6 / max 12 | Evaluated at `event_step` |

## Calibration Truth Consistency (`CAL01`, 20480 rows)

- Cutoffs: `[18, 30, 42, 54, 66]`
- Total burnable cells: `3890` of 4,096
- `burning_now <= affected_now`: `True`
- `new_affected_3 <= new_affected_6`: `True`
- New cells never already affected: `True`
- Affected cells always burnable: `True`
- `burnable` matches non-rock terrain exactly: `True`

| Cutoff | Burning now | Affected now | New in +3 steps | New in +6 steps |
|---:|---:|---:|---:|---:|
| 18 | 94 | 170 | 73 | 172 |
| 30 | 209 | 569 | 127 | 275 |
| 42 | 338 | 1211 | 229 | 415 |
| 54 | 404 | 2060 | 226 | 422 |
| 66 | 398 | 2920 | 242 | 409 |

## Cleaned Wind Summary by Scenario (Circular Mean `wind_from_deg`)

| Scenario | Deduped packets | Early (0-17) | Mid (24-47) | Late (54-72) |
|---|---:|---|---|---|
| `BLIND01` | 1300 | 76.6 deg @ 6.99 m/s | 240.5 deg @ 9.65 m/s | 148.3 deg @ 7.71 m/s |
| `BLIND02` | 1302 | 75.4 deg @ 7.16 m/s | 318.9 deg @ 9.8 m/s | 171.7 deg @ 7.81 m/s |
| `CAL01` | 1314 | 72.8 deg @ 6.87 m/s | 190.1 deg @ 9.98 m/s | 27.1 deg @ 7.74 m/s |
