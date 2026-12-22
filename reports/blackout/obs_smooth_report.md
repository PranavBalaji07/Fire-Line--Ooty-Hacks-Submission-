# Phase C3: Smooth Cross-Fitted Per-Source Observation Model (CAL01)

Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Strictly leave-one-cutoff-out across `[18, 30, 42, 54, 66]`.

## Out-of-Fold 3-Class Log Loss (U / B / X)

| Held Cutoff | n | 5-bin Laplace | Monotone Logistic (B vs U) | Contaminated Gaussian Mixture (U/B/X) |
|---:|---:|---:|---:|---:|
| 18 | 439 | 0.7644 | 0.7918 | 0.7520 |
| 30 | 325 | 0.7531 | 0.7767 | 0.7405 |
| 42 | 438 | 0.7391 | 0.8150 | 0.7309 |
| 54 | 456 | 0.8822 | 0.9711 | 0.8717 |
| 66 | 494 | 1.1681 | 1.2329 | 1.1968 |
| **Mean** | 2152 | **0.8614** | **0.9175** | **0.8584** |

Gate: Mixture beats 5-bin on **4/5** cutoffs and beats monotone logistic on **5/5** cutoffs.

## Latency Diagnostic (fixed event_step == cutoff)

| Latency | n | ROC-AUC (burning) | MAE vs burning |
|---|---:|---:|---:|
| 0-1 steps | 985 | 0.9014 | 0.2506 |
| 2-4 steps | 802 | 0.9285 | 0.2343 |
| 5+ steps | 365 | 0.9499 | 0.2271 |

## Fitted Contaminated Gaussian Parameters (full 5-cutoff fit for blind scenarios)

| Source | U (mu, sd) | B (mu, sd) | X residual heat (mu, sd) | Outlier eps | Exact AUC |
|---|---|---|---|---:|---:|
| DRONE_A | (0.1293, 0.1069) | (0.8165, 0.1082) | (0.2477, 0.1076) | 0.1906 | 0.9037 |
| DRONE_B | (0.1661, 0.1491) | (0.8508, 0.1424) | (0.2522, 0.1562) | 0.22 | 0.9157 |
| GROUND_A | (0.1229, 0.0993) | (0.7927, 0.1362) | (0.1766, 0.1334) | 0.1372 | 0.9499 |
| SAT_A | (0.1355, 0.1309) | (0.7886, 0.1448) | (0.2404, 0.1632) | 0.22 | 0.9116 |
