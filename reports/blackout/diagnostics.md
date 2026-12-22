# PS1 Blackout Diagnostics - Candidate-Set Decomposition (CAL01)

Candidate set = cells burnable and unaffected at cutoff (pooled `12,520` cell-cutoffs across `[18, 30, 42, 54, 66]`). All numbers are evaluation-only on `CAL01` (in-sample for calibrated dynamics).

## Experiment Comparison

| Experiment | new_3 AUC | new_3 PR | new_3 LL | new_3 BSS | new_6 AUC | new_6 PR | new_6 LL | new_6 BSS | E[new_6] / Obs | new_6 AUC (18/30/42/54/66) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Current full assimilation (submitted) | 0.947 | 0.509 | 0.154 | 0.279 | 0.943 | 0.654 | 0.200 | 0.442 | 1589/1693 | 0.990/0.969/0.901/0.877/0.873 |
| Physics-only from ignition (est wind, M=60) | 0.879 | 0.284 | 0.203 | 0.140 | 0.884 | 0.435 | 0.288 | 0.229 | 1282/1693 | 0.985/0.955/0.831/0.690/0.700 |
| Physics-only from ignition (oracle wind, M=60) | 0.888 | 0.296 | 0.195 | 0.147 | 0.900 | 0.478 | 0.264 | 0.265 | 1244/1693 | 0.988/0.959/0.861/0.732/0.717 |
| TRUE state, oracle wind, calibrated | 0.983 | 0.815 | 0.085 | 0.615 | 0.984 | 0.899 | 0.113 | 0.708 | 1601/1693 | 0.989/0.991/0.980/0.966/0.953 |
| TRUE state, persistent wind | 0.983 | 0.814 | 0.085 | 0.616 | 0.981 | 0.884 | 0.126 | 0.689 | 1618/1693 | 0.992/0.992/0.965/0.965/0.952 |
| TRUE state, oracle wind, speedScale=0 | 0.982 | 0.808 | 0.088 | 0.616 | 0.984 | 0.894 | 0.115 | 0.704 | 1762/1693 | 0.991/0.991/0.981/0.965/0.951 |
| TRUE state, oracle wind, speedScale=-0.1 | 0.982 | 0.811 | 0.087 | 0.616 | 0.984 | 0.898 | 0.113 | 0.708 | 1653/1693 | 0.991/0.991/0.980/0.966/0.952 |
| TRUE state, oracle wind, speedScale=+0.3 | 0.982 | 0.802 | 0.096 | 0.595 | 0.983 | 0.881 | 0.148 | 0.655 | 2093/1693 | 0.991/0.991/0.979/0.963/0.947 |
| Current assimilation + LOCO logit recalibration | 0.943 | 0.503 | 0.140 | 0.340 | 0.941 | 0.648 | 0.200 | 0.439 | 1714/1693 | 0.990/0.970/0.903/0.880/0.880 |
| Oracle-obs bound (real sensor mask, oracle wind) | 0.929 | 0.488 | 0.155 | 0.281 | 0.935 | 0.669 | 0.209 | 0.414 | 1524/1693 | 0.992/0.966/0.931/0.822/0.801 |

## Expected vs Observed New Cells & False Alarms (submitted predictions)

| Cutoff | E[new_3] | Obs new_3 | E[new_6] | Obs new_6 | False alarms (p_new6 > 0.3) |
|---:|---:|---:|---:|---:|---:|
| 18 | 51 | 73 | 183 | 172 | 125 |
| 30 | 92 | 127 | 306 | 275 | 217 |
| 42 | 121 | 229 | 403 | 415 | 306 |
| 54 | 139 | 226 | 432 | 422 | 311 |
| 66 | 104 | 242 | 265 | 409 | 99 |

## Distance-to-Front Mix of True New Cells (new_affected_6)

| Cutoff | Total | Dist 1 | Dist 2 | Dist >= 3 | Missed (p < 0.1) |
|---:|---:|---:|---:|---:|---:|
| 18 | 172 | 42.4% | 30.8% | 26.7% | 0.6% |
| 30 | 275 | 46.5% | 29.8% | 23.6% | 1.5% |
| 42 | 415 | 48.4% | 31.3% | 20.2% | 9.9% |
| 54 | 422 | 52.8% | 28.7% | 18.5% | 2.4% |
| 66 | 409 | 59.4% | 27.6% | 13.0% | 6.4% |

## Near-Front (<= 2 cells) Reliability by Land Cover (new_affected_6, cutoffs 54 & 66)

| Land cover | Cutoff | n | Observed rate | Mean predicted |
|---|---:|---:|---:|---:|
| forest | 54 | 243 | 0.712 | 0.461 |
| forest | 66 | 223 | 0.758 | 0.418 |
| grass | 54 | 132 | 0.720 | 0.476 |
| grass | 66 | 123 | 0.732 | 0.423 |
| shrub | 54 | 116 | 0.655 | 0.480 |
| shrub | 66 | 135 | 0.719 | 0.427 |
