# Phase E: Wind Model Refinements & Thermal Age Diagnostic (CAL01)

Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Evaluated with Phase C hybrid config (`N=300`, LOCO smooth obs model).

## E1: Wind Refinements (6-step RMSE vs Oracle + Candidate-Set Forecast Gate)

| Variant | Speed RMSE (m/s) | Dir RMSE (deg) | n3 AUC/PR/LL | n6 AUC/PR/LL | BSS | Wins LL (/5) | Wins AUC (/5) | Verdict |
|---|---:|---:|---|---|---:|---:|---:|---|
| Baseline wind estimator | 0.920 | 60.8 | 0.947/0.484/0.151 | 0.948/0.670/0.204 | 0.416 | 0/5 | 0/5 | BASE |
| + per-station speed bias removal | 0.847 | 60.8 | 0.946/0.518/0.154 | 0.945/0.669/0.216 | 0.421 | 2/5 | 2/5 | REJECT |
| + obs/process noise separation | 0.920 | 60.8 | 0.947/0.483/0.151 | 0.946/0.659/0.210 | 0.407 | 0/5 | 2/5 | REJECT |
| + regime-switching drift cone | 0.920 | 60.8 | 0.947/0.486/0.151 | 0.946/0.665/0.208 | 0.412 | 2/5 | 3/5 | REJECT |
| + all three combined | 0.847 | 60.8 | 0.946/0.517/0.154 | 0.944/0.665/0.218 | 0.419 | 2/5 | 2/5 | REJECT |

## E2: Thermal Reading vs Filtered Burning Age

Linear correlation across n=161 matched burning cells: r=0.0291, r^2=0.0008.

| Age bucket (steps) | n | Mean thermal | Std |
|---|---:|---:|---:|
| age [0, 1.5) | 8 | 0.7918 | 0.0922 |
| age [1.5, 3.0) | 110 | 0.7583 | 0.2237 |
| age [3.0, 4.5) | 43 | 0.7835 | 0.2070 |
| age [4.5, 6.5] | 0 | 0.0000 | 0.0000 |

## Source-Stratified Latency Check

| Source | Latency (steps) | n | ROC-AUC |
|---|---|---:|---:|
| DRONE_A | 0-1 | 220 | 0.8650 |
| DRONE_A | 2-4 | 192 | 0.9264 |
| DRONE_A | 5+ | 93 | 0.9676 |
| DRONE_B | 0-1 | 224 | 0.9248 |
| DRONE_B | 2-4 | 183 | 0.8953 |
| DRONE_B | 5+ | 95 | 0.9562 |
| GROUND_A | 0-1 | 153 | 0.9332 |
| GROUND_A | 2-4 | 148 | 0.9717 |
| GROUND_A | 5+ | 58 | 0.9375 |
| SAT_A | 0-1 | 388 | 0.8949 |
| SAT_A | 2-4 | 279 | 0.9275 |
| SAT_A | 5+ | 119 | 0.9425 |
