# Data Quality Report - PS1 The Blackout: Wind Shift (`source: benchmark`, synthetic benchmark)

Generated at: `2026-12-21T00:00:00Z`

| Dataset | Rows before | Rows after | Missing before | Missing after | Duplicates removed | Outliers flagged | Values imputed |
|---|---:|---:|---:|---:|---:|---:|---:|
| `core_reference/terrain.csv` | 4186 | 4096 | 205 | 0 | 90 | 70 | 200 |
| `core_reference/weather.csv` | 1571 | 1536 | 75 | 0 | 35 | 0 | 75 |
| `core_reference/historical_transitions.csv` | 12120 | 12000 | 303 | 0 | 120 | 0 | 300 |
| `weather_packets.csv` | 4087 | 3916 | 721 | 1257 | 171 | 572 | 0 |
| `thermal_packets.csv` | 60533 | 54167 | 4079 | 0 | 1354 | 3089 | 0 |
| `core_reference/resources.csv` | 6 | 6 | 0 | 0 | 0 | 0 | 0 |

All cleaning operations preserve immutable raw CSVs, append boolean flag columns for every correction/mask/imputation, reject corrupted out-of-range wind directions without wrapping, and retain valid sibling fields inside partially corrupted weather packets.
