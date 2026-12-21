# Data Audit — PS1 The Blackout: Wind Shift (`source: real`)

Generated directly from `data/raw/blackout/` (no values copied from prompt text).
Generated at: `2026-12-21T00:00:00Z`

## Written Problem Statement / Rubric Check

Official mission brief supplied (`PS 01 | BONUS MISSION | 01 / 01`, "The Blackout: Wind Shift", Ooty Hacks 2026 / Hackhere). Key decisions resolved from the brief:
- Brief marks the dataset **"Synthetic benchmark only."** It is exported as `source: "real"` (organiser-supplied benchmark, not the procedural generator) with explicit disclosure in every report, API response, and UI banner that the brief labels it a synthetic benchmark only.
- All 4 mission objectives apply, including **bo-7** dynamic firefighting containment optimization with the 6-unit fleet (`core_reference/resources.csv`).
- Strict causal cutoff enforced: at checkpoint `c`, only packets with `available_step <= c` are readable (`event_step` is measurement time; `available_step` is arrival time).
- Core execution runs completely offline with zero external network calls or database dependency.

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

## Complete Schema, CRS, Resolution, Time Span & Value Ranges (PART 3 Step 1)

- **Format:** UTF-8 CSV (all 10 files).
- **CRS / Spatial reference:** Local planar Cartesian grid (`x_m`, `y_m`, metres, no EPSG/WGS84 projection supplied in raw files). `y_m` increases northward (`C0000` at `(0, 0)` south-west; `C4095` at `(6300, 6300)` north-east). Export flips rows to engine convention (`engine_row = 63 - data_row`).
- **Resolution & Extent:** `64 x 64` cells, `100 m` spacing (`6.4 km x 6.4 km`); weather stations form an `8 x 8` lattice (`350..5950 m`, `800 m` spacing) treated as a domain-wide time series because shift timing showed no spatial front (`R^2 <= 0.08`).
- **Time span & step:** `dt = 10 min`, event steps `0..72` (12 hours); packet availability steps `0..84` due to `0..12` step arrival latency; `core_reference/weather.csv` covers `hour = 0..23` (24 hours).

| File | Shape (rows x cols) | Columns | Dups | Raw missing % | Raw numeric ranges (incl. sentinels/unconverted units) | Grid / Time mapping |
|---|---|---|---:|---|---|---|
| `scenario_catalog.csv` | `3 x 5` | `scenario_id, split, initial_step, last_truth_step, initial_ignition_cell` | 0 | none | `initial_step=0`, `last_truth_step=72` | Ignition `C2015` -> data `(31,31)` -> engine `(32,31)` |
| `checkpoints.csv` | `15 x 5` | `scenario_id, cutoff_step, cutoff_minute, forecast_horizon_steps_1, forecast_horizon_steps_2` | 0 | none | `cutoff_step=[18,66]`, `cutoff_minute=[180,660]`, `h1=3`, `h2=6` | Causal cutoff `available_step <= cutoff_step` |
| `sensor_sources.csv` | `4 x 4` | `source_id, sensor_type, thermal_units, description` | 0 | none | categorical | Source IDs `DRONE_A, DRONE_B, SAT_A, GROUND_A` |
| `calibration_truth.csv` | `20480 x 8` | `scenario_id, cutoff_step, cell_id, burning_now, affected_now, new_affected_3, new_affected_6, burnable` | 0 | none | binary `{0,1}`, `cutoff_step=[18,66]` | `CAL01` only; flipped to engine row order strictly in eval/calibration |
| `core_reference/terrain.csv` | `4186 x 8` | `cell_id, x_m, y_m, elevation, elevation_unit, fuel_density, fuel_moisture, land_cover` | 90 | `fuel_moisture: 3.2%` | `x_m,y_m=[0,6300]`, `elevation=[1482.14,7657.12]` (m & ft), `fuel_density=[-999,1.00]`, `fuel_moisture=[0.08,0.40]` | Exact 1:1 onto 64x64 after dedupe + row flip + `ft -> m` |
| `core_reference/weather.csv` | `1571 x 9` | `station_id, hour, x_m, y_m, wind_speed, speed_unit, wind_from_deg, temp_c, humidity_pct` | 35 | `wind_speed: 4.77%` | `hour=[0,23]`, `wind_speed=[3.10,34.84]` (m/s & km/h), `wind_from_deg=[40.88,146.65]`, `temp_c=[14.85,29.44]`, `rh=[15.40,69.87]` | Hourly background stations interpolated to 10-min domain consensus |
| `core_reference/historical_transitions.csv` | `12120 x 7` | `scenario_id, fuel_density, moisture, slope_deg, wind_toward_target_ms, distance_m, ignited_next_step` | 120 | `moisture: 2.5%` | `scenario_id=[0,119]`, `fuel_density=[0.05,1.00]`, `moisture=[0.05,0.50]`, `slope_deg=[-30.00,29.99]`, `wind_toward=[-12,12]`, `distance_m=[100,141.42]`, `ignited=[0,1]` | Pairwise 8-neighbour 10-min spread transitions (no cell coords/dates); fits `spread_model.json` |
| `core_reference/resources.csv` | `6 x 5` | `unit_id, start_cell, speed_m_per_min, capacity_cells, cooldown_min` | 0 | none | `speed=[60,100]`, `capacity=[6,14]`, `cooldown=[25,50]` | `U1..U6` mapped to `data/export/fleet.json` & engine bases |
| `thermal_packets.csv` | `60533 x 9` | `scenario_id, packet_id, source_id, cell_id, event_step, available_step, thermal_value, thermal_unit, quality_hint` | 1354 | `thermal_value: 3.27%` | `event_step=[0,72]`, `available_step=[0,84]`, `thermal_value=[-999,190]` (frac & pct), `quality_hint=[0,1]` | Mapped to `engine_row, engine_col`, normalised `[0,1]`, evaluated at `event_step` |
| `weather_packets.csv` | `4087 x 12` | `scenario_id, packet_id, station_id, event_step, available_step, x_m, y_m, wind_speed, speed_unit, wind_from_deg, temp_c, humidity_pct` | 171 | `speed: 4.62%, dir: 4.06%, temp: 4.94%, rh: 4.01%` | `event_step=[0,72]`, `available_step=[0,84]`, `speed=[-999,342]`, `dir=[-999,721]`, `temp=[-999,33.92]`, `rh=[-999,145]` | Cleaned fields aggregated per `event_step` strictly for `available_step <= c` |

## Label Availability & PART 3 Step 3 Decision

- **Cell-level daily ignition labels:** **NOT present** in `data/raw/blackout/` (`historical_transitions.csv` has no coordinates or timestamps; `calibration_truth.csv` is a single scenario `CAL01`). Therefore, per PART 3 Step 3, `data/export/world.json` exports a **transparent heuristic risk layer** (`risk_source: "heuristic"`, formula and weights in `python/configs/blackout.yaml`) and claims no ML ignition accuracy.
- **Pairwise spread labels:** Present in `historical_transitions.csv` (`12,000` deduplicated transitions across 120 scenarios) -> used separately to fit `data/export/spread_model.json` (`CV ROC-AUC 0.8322`).
- **Residual inconsistencies noted:** `weather_packets.csv` contains 45 non-sentinel negative wind speeds (masked to `NaN`); `quality_hint` is empirically uninformative (`MAE 0.181-0.256`); `resources.csv` yields fractional cooldown steps (`U4=2.5, U6=3.5, U3=4.5`, rounded up with `Math.ceil`); no settlements/assets layer is provided (`settlements = []`).
