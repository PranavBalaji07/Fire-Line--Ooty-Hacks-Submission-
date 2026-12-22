# PS1 Blackout Diagnostics - Candidate-Set Decomposition (CAL01)

Candidate set = cells burnable and unaffected at cutoff (pooled `12,520` cell-cutoffs across `[18, 30, 42, 54, 66]`). All numbers are evaluation-only on `CAL01` (in-sample for calibrated dynamics).

## Experiment Comparison

| Experiment | new_3 AUC | new_3 PR | new_3 LL | new_3 BSS | new_6 AUC | new_6 PR | new_6 LL | new_6 BSS | E[new_6] / Obs | new_6 AUC (18/30/42/54/66) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Current full assimilation (submitted) | 0.948 | 0.503 | 0.148 | 0.275 | 0.942 | 0.648 | 0.200 | 0.438 | 1631/1693 | 0.989/0.969/0.898/0.873/0.868 |
| Physics-only from ignition (est wind, M=60) | 0.879 | 0.284 | 0.203 | 0.140 | 0.884 | 0.435 | 0.288 | 0.229 | 1282/1693 | 0.985/0.955/0.831/0.690/0.700 |
| Physics-only from ignition (oracle wind, M=60) | 0.888 | 0.296 | 0.195 | 0.147 | 0.900 | 0.478 | 0.264 | 0.265 | 1244/1693 | 0.988/0.959/0.861/0.732/0.717 |
| TRUE state, oracle wind, calibrated | 0.983 | 0.815 | 0.085 | 0.615 | 0.984 | 0.899 | 0.113 | 0.708 | 1601/1693 | 0.989/0.991/0.980/0.966/0.953 |
| TRUE state, persistent wind | 0.983 | 0.814 | 0.085 | 0.616 | 0.981 | 0.884 | 0.126 | 0.689 | 1618/1693 | 0.992/0.992/0.965/0.965/0.952 |
| TRUE state, oracle wind, speedScale=0 | 0.982 | 0.808 | 0.088 | 0.616 | 0.984 | 0.894 | 0.115 | 0.704 | 1762/1693 | 0.991/0.991/0.981/0.965/0.951 |
| TRUE state, oracle wind, speedScale=-0.1 | 0.982 | 0.811 | 0.087 | 0.616 | 0.984 | 0.898 | 0.113 | 0.708 | 1653/1693 | 0.991/0.991/0.980/0.966/0.952 |
| TRUE state, oracle wind, speedScale=+0.3 | 0.982 | 0.802 | 0.096 | 0.595 | 0.983 | 0.881 | 0.148 | 0.655 | 2093/1693 | 0.991/0.991/0.979/0.963/0.947 |
| Current assimilation + LOCO logit recalibration | 0.946 | 0.497 | 0.137 | 0.332 | 0.941 | 0.643 | 0.200 | 0.439 | 1713/1693 | 0.989/0.969/0.902/0.877/0.878 |
| Oracle-obs bound (real sensor mask, oracle wind) | 0.929 | 0.488 | 0.155 | 0.281 | 0.935 | 0.669 | 0.209 | 0.414 | 1524/1693 | 0.992/0.966/0.931/0.822/0.801 |

## Expected vs Observed New Cells & False Alarms (submitted predictions)

| Cutoff | E[new_3] | Obs new_3 | E[new_6] | Obs new_6 | False alarms (p_new6 > 0.3) |
|---:|---:|---:|---:|---:|---:|
| 18 | 51 | 73 | 182 | 172 | 124 |
| 30 | 94 | 127 | 312 | 275 | 220 |
| 42 | 124 | 229 | 411 | 415 | 312 |
| 54 | 141 | 226 | 440 | 422 | 325 |
| 66 | 109 | 242 | 287 | 409 | 125 |

## Distance-to-Front Mix of True New Cells (new_affected_6)

| Cutoff | Total | Dist 1 | Dist 2 | Dist >= 3 | Missed (p < 0.1) |
|---:|---:|---:|---:|---:|---:|
| 18 | 172 | 42.4% | 30.8% | 26.7% | 0.6% |
| 30 | 275 | 46.5% | 29.8% | 23.6% | 1.1% |
| 42 | 415 | 48.4% | 31.3% | 20.2% | 9.9% |
| 54 | 422 | 52.8% | 28.7% | 18.5% | 1.9% |
| 66 | 409 | 59.4% | 27.6% | 13.0% | 3.2% |

## Near-Front (<= 2 cells) Reliability by Land Cover (new_affected_6, cutoffs 54 & 66)

| Land cover | Cutoff | n | Observed rate | Mean predicted |
|---|---:|---:|---:|---:|
| forest | 54 | 243 | 0.712 | 0.458 |
| forest | 66 | 223 | 0.758 | 0.425 |
| grass | 54 | 132 | 0.720 | 0.465 |
| grass | 66 | 123 | 0.732 | 0.446 |
| shrub | 54 | 116 | 0.655 | 0.469 |
| shrub | 66 | 135 | 0.719 | 0.444 |
