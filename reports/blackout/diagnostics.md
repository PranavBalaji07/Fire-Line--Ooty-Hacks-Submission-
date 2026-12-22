# PS1 Blackout Diagnostics — Candidate-Set Decomposition (CAL01)

Candidate set = cells burnable and unaffected at cutoff (pooled `11,520` cell-cutoffs across `[18, 30, 42, 54, 66]`). All numbers are evaluation-only on `CAL01` (in-sample for calibrated dynamics).

## Experiment Comparison

| Experiment | new_3 AUC | new_3 PR | new_3 LL | new_3 BSS | new_6 AUC | new_6 PR | new_6 LL | new_6 BSS | E[new_6] / Obs | new_6 AUC (18/30/42/54/66) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Current full assimilation (submitted) | 0.935 | 0.473 | 0.166 | 0.243 | 0.936 | 0.641 | 0.233 | 0.379 | 1143/1693 | 0.990/0.972/0.889/0.836/0.869 |
| Physics-only from ignition (est wind, M=60) | 0.904 | 0.345 | 0.187 | 0.168 | 0.907 | 0.508 | 0.264 | 0.278 | 1150/1693 | 0.988/0.962/0.848/0.757/0.792 |
| Physics-only from ignition (oracle wind, M=60) | 0.907 | 0.359 | 0.187 | 0.173 | 0.919 | 0.548 | 0.248 | 0.302 | 1113/1693 | 0.990/0.965/0.883/0.790/0.792 |
| TRUE state, oracle wind, calibrated | 0.982 | 0.814 | 0.087 | 0.610 | 0.983 | 0.900 | 0.114 | 0.704 | 1546/1693 | 0.989/0.991/0.979/0.967/0.954 |
| TRUE state, persistent wind | 0.983 | 0.815 | 0.086 | 0.613 | 0.981 | 0.887 | 0.124 | 0.687 | 1566/1693 | 0.992/0.991/0.965/0.966/0.953 |
| TRUE state, oracle wind, speedScale=0 | 0.982 | 0.808 | 0.088 | 0.616 | 0.984 | 0.894 | 0.115 | 0.704 | 1762/1693 | 0.991/0.991/0.981/0.965/0.951 |
| TRUE state, oracle wind, speedScale=-0.1 | 0.982 | 0.811 | 0.087 | 0.616 | 0.984 | 0.898 | 0.113 | 0.708 | 1653/1693 | 0.991/0.991/0.980/0.966/0.952 |
| TRUE state, oracle wind, speedScale=+0.3 | 0.982 | 0.802 | 0.096 | 0.595 | 0.983 | 0.881 | 0.148 | 0.655 | 2093/1693 | 0.991/0.991/0.979/0.963/0.947 |
| Current assimilation + LOCO logit recalibration | 0.930 | 0.449 | 0.150 | 0.291 | 0.931 | 0.623 | 0.214 | 0.413 | 1701/1693 | 0.990/0.972/0.889/0.836/0.869 |
| Oracle-obs bound (real sensor mask, oracle wind) | 0.944 | 0.552 | 0.144 | 0.326 | 0.951 | 0.730 | 0.189 | 0.471 | 1419/1693 | 0.993/0.974/0.946/0.871/0.857 |

## Expected vs Observed New Cells & False Alarms (submitted predictions)

| Cutoff | E[new_3] | Obs new_3 | E[new_6] | Obs new_6 | False alarms (p_new6 > 0.3) |
|---:|---:|---:|---:|---:|---:|
| 18 | 50 | 73 | 125 | 172 | 48 |
| 30 | 87 | 127 | 212 | 275 | 109 |
| 42 | 114 | 229 | 278 | 415 | 161 |
| 54 | 147 | 226 | 324 | 422 | 253 |
| 66 | 100 | 242 | 203 | 409 | 59 |

## Distance-to-Front Mix of True New Cells (new_affected_6)

| Cutoff | Total | Dist 1 | Dist 2 | Dist >= 3 | Missed (p < 0.1) |
|---:|---:|---:|---:|---:|---:|
| 18 | 172 | 42.4% | 30.8% | 26.7% | 1.7% |
| 30 | 275 | 46.5% | 29.8% | 23.6% | 4.7% |
| 42 | 415 | 48.4% | 31.3% | 20.2% | 22.4% |
| 54 | 422 | 52.8% | 28.7% | 18.5% | 9.5% |
| 66 | 409 | 59.4% | 27.6% | 13.0% | 8.3% |

## Near-Front (<= 2 cells) Reliability by Land Cover (new_affected_6, cutoffs 54 & 66)

| Land cover | Cutoff | n | Observed rate | Mean predicted |
|---|---:|---:|---:|---:|
| forest | 54 | 243 | 0.712 | 0.309 |
| forest | 66 | 223 | 0.758 | 0.297 |
| grass | 54 | 132 | 0.720 | 0.309 |
| grass | 66 | 123 | 0.732 | 0.320 |
| shrub | 54 | 116 | 0.655 | 0.330 |
| shrub | 66 | 135 | 0.719 | 0.321 |
