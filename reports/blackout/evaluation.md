# PS1 The Blackout: Wind Shift - CAL01 Evaluation

Data source: `real` (organiser-supplied PS 01 benchmark; brief states "Synthetic benchmark only").
Particles: 300. Calibrated parameters (in-sample on CAL01): burnDuration=6, speedScale=-0.2, windUncertaintyScale=1, obsTempering=0.05.

> Note: CAL01 is the single scenario with ground truth. Global parameter LOCO-CV scores are recorded in `reports/blackout/calibration.json`. In-sample scores must not be quoted as blind-scenario performance.

## Summary Across Horizons (Pooled over 5 cutoffs x 4,096 cells = 20,480 rows)

| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss | Runtime (s) |
|---|---:|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5736 | 0.2001 | 0.1161 | 0.9513 | 0.0 |
| 2. Thermal-only spatial smoothing (no physics) | 0.7162 | 0.2972 | 0.0902 | 0.3181 | 0.3 |
| 3. Physics-only ensemble (bo-4) | 0.9349 | 0.5232 | 0.0457 | 0.1471 | 6.8 |
| 4. Full assimilation (bo-6 PF) | 0.9476 | 0.5899 | 0.0416 | 0.1386 | 8.6 |
| 5. Full assimilation (wind uncertainty OFF) | 0.9511 | 0.6031 | 0.0404 | 0.1346 | 8.5 |
| 6. Full assimilation (quality_hint weighting) | 0.9435 | 0.5774 | 0.0426 | 0.1429 | 8.8 |

Assessment: On CAL01 (in-sample calibration), full assimilation improves mean log-loss by 0.0085 (0.1471 -> 0.1386) and mean ROC-AUC by +0.0127 over physics-only. Because CAL01 is the only truth scenario, these scores are in-sample and blind performance may differ.

## Pooled Per-Horizon Metrics

| Method | Horizon | ROC-AUC | PR-AUC | Brier | Log Loss | Thr | F1 | Prec | Rec |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| persistence | burning_now | 0.5572 | 0.0866 | 0.1270 | 0.7454 | 0.5 | 0.1304 | 0.1121 | 0.1559 |
| persistence | affected_now | 0.7372 | 0.5875 | 0.2109 | 1.3127 | 0.5 | 0.4986 | 0.6592 | 0.4009 |
| persistence | new_affected_3 | 0.5000 | 0.0438 | 0.0438 | 0.6051 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| persistence | new_affected_6 | 0.5000 | 0.0827 | 0.0827 | 1.1421 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | burning_now | 0.7026 | 0.1180 | 0.0850 | 0.3171 | 0.5 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | affected_now | 0.9304 | 0.8882 | 0.1565 | 0.4830 | 0.5 | 0.5029 | 0.9667 | 0.3398 |
| thermal_only | new_affected_3 | 0.5972 | 0.0599 | 0.0437 | 0.1905 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | new_affected_6 | 0.6346 | 0.1227 | 0.0757 | 0.2817 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| physics_only | burning_now | 0.9282 | 0.4106 | 0.0487 | 0.1518 | 0.5 | 0.2414 | 0.4904 | 0.1601 |
| physics_only | affected_now | 0.9875 | 0.9752 | 0.0419 | 0.1363 | 0.5 | 0.9154 | 0.9081 | 0.9228 |
| physics_only | new_affected_3 | 0.9087 | 0.2773 | 0.0356 | 0.1221 | 0.3 | 0.1551 | 0.3867 | 0.0970 |
| physics_only | new_affected_6 | 0.9153 | 0.4295 | 0.0565 | 0.1780 | 0.3 | 0.4609 | 0.4230 | 0.5062 |
| assim_full | burning_now | 0.9453 | 0.5213 | 0.0439 | 0.1393 | 0.5 | 0.4538 | 0.5563 | 0.3832 |
| assim_full | affected_now | 0.9898 | 0.9796 | 0.0372 | 0.1275 | 0.5 | 0.9238 | 0.9334 | 0.9144 |
| assim_full | new_affected_3 | 0.9248 | 0.3414 | 0.0336 | 0.1176 | 0.3 | 0.3388 | 0.4121 | 0.2876 |
| assim_full | new_affected_6 | 0.9307 | 0.5172 | 0.0517 | 0.1698 | 0.3 | 0.5292 | 0.4638 | 0.6161 |
| assim_no_wind_unc | burning_now | 0.9486 | 0.5394 | 0.0428 | 0.1354 | 0.5 | 0.4651 | 0.5667 | 0.3943 |
| assim_no_wind_unc | affected_now | 0.9909 | 0.9812 | 0.0354 | 0.1225 | 0.5 | 0.9284 | 0.9409 | 0.9162 |
| assim_no_wind_unc | new_affected_3 | 0.9303 | 0.3557 | 0.0330 | 0.1146 | 0.3 | 0.3610 | 0.4323 | 0.3099 |
| assim_no_wind_unc | new_affected_6 | 0.9344 | 0.5362 | 0.0504 | 0.1659 | 0.3 | 0.5506 | 0.4822 | 0.6415 |
| assim_quality_hint | burning_now | 0.9413 | 0.5071 | 0.0447 | 0.1431 | 0.5 | 0.4290 | 0.5524 | 0.3507 |
| assim_quality_hint | affected_now | 0.9893 | 0.9788 | 0.0383 | 0.1299 | 0.5 | 0.9199 | 0.9318 | 0.9084 |
| assim_quality_hint | new_affected_3 | 0.9198 | 0.3279 | 0.0340 | 0.1208 | 0.3 | 0.3158 | 0.4168 | 0.2542 |
| assim_quality_hint | new_affected_6 | 0.9234 | 0.4956 | 0.0533 | 0.1779 | 0.3 | 0.5061 | 0.4437 | 0.5889 |

## Per-Cutoff ROC-AUC / Log Loss (Full Assimilation vs Physics-Only)

| Cutoff | Method | aff AUC | burn AUC | new3 AUC | new6 AUC | aff LL | burn LL | new3 LL | new6 LL | ESS mean/min |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 18 | physics_only | 0.9965 | 0.9894 | 0.9824 | 0.9837 | 0.0323 | 0.0384 | 0.0409 | 0.0660 | - |
| 18 | assim_full | 0.9971 | 0.9905 | 0.9851 | 0.9858 | 0.0309 | 0.0361 | 0.0387 | 0.0626 | 262.4/194 |
| 18 | assim_no_wind_unc | 0.9970 | 0.9906 | 0.9850 | 0.9859 | 0.0311 | 0.0361 | 0.0386 | 0.0620 | 263.5/196 |
| 18 | assim_quality_hint | 0.9970 | 0.9905 | 0.9846 | 0.9854 | 0.0311 | 0.0366 | 0.0393 | 0.0636 | 280.5/241.3 |
| 30 | physics_only | 0.9941 | 0.9684 | 0.9528 | 0.9569 | 0.0753 | 0.0939 | 0.0803 | 0.1250 | - |
| 30 | assim_full | 0.9948 | 0.9737 | 0.9589 | 0.9605 | 0.0701 | 0.0860 | 0.0756 | 0.1183 | 241.5/131.2 |
| 30 | assim_no_wind_unc | 0.9948 | 0.9741 | 0.9584 | 0.9599 | 0.0690 | 0.0851 | 0.0757 | 0.1184 | 243.7/138.5 |
| 30 | assim_quality_hint | 0.9948 | 0.9732 | 0.9562 | 0.9593 | 0.0703 | 0.0868 | 0.0769 | 0.1198 | 259.1/139.4 |
| 42 | physics_only | 0.9841 | 0.9277 | 0.8983 | 0.8717 | 0.1504 | 0.1690 | 0.1506 | 0.2388 | - |
| 42 | assim_full | 0.9833 | 0.9283 | 0.8967 | 0.8770 | 0.1658 | 0.1783 | 0.1652 | 0.2662 | 231.6/99.4 |
| 42 | assim_no_wind_unc | 0.9850 | 0.9304 | 0.8970 | 0.8752 | 0.1558 | 0.1729 | 0.1635 | 0.2645 | 229.2/129.6 |
| 42 | assim_quality_hint | 0.9829 | 0.9271 | 0.8906 | 0.8635 | 0.1668 | 0.1763 | 0.1705 | 0.2832 | 243.8/124.8 |
| 54 | physics_only | 0.9698 | 0.8662 | 0.8266 | 0.8529 | 0.2213 | 0.2330 | 0.1713 | 0.2466 | - |
| 54 | assim_full | 0.9779 | 0.9042 | 0.8583 | 0.8821 | 0.1923 | 0.2101 | 0.1648 | 0.2319 | 220.9/119.5 |
| 54 | assim_no_wind_unc | 0.9822 | 0.9107 | 0.8821 | 0.8995 | 0.1768 | 0.2033 | 0.1541 | 0.2176 | 218.8/103 |
| 54 | assim_quality_hint | 0.9780 | 0.8990 | 0.8567 | 0.8790 | 0.1906 | 0.2157 | 0.1642 | 0.2325 | 237/138.2 |
| 66 | physics_only | 0.9667 | 0.8761 | 0.8878 | 0.9095 | 0.2020 | 0.2248 | 0.1673 | 0.2138 | - |
| 66 | assim_full | 0.9769 | 0.9274 | 0.9285 | 0.9490 | 0.1785 | 0.1858 | 0.1436 | 0.1702 | 218.7/100.1 |
| 66 | assim_no_wind_unc | 0.9779 | 0.9330 | 0.9323 | 0.9515 | 0.1797 | 0.1794 | 0.1411 | 0.1672 | 213.6/95.8 |
| 66 | assim_quality_hint | 0.9737 | 0.9125 | 0.9175 | 0.9336 | 0.1906 | 0.2004 | 0.1529 | 0.1903 | 228.7/115.9 |

## Per-Source Sensor Reliability (Exact event_step == cutoff_step)

| Source | Matched n | ROC-AUC | PR-AUC |
|---|---:|---:|---:|
| DRONE_A | 505 | 0.9037 | 0.4873 |
| DRONE_B | 502 | 0.9157 | 0.6555 |
| GROUND_A | 359 | 0.9499 | 0.4380 |
| SAT_A | 786 | 0.9116 | 0.4975 |

## quality_hint Diagnostic

| Hint Bin | Count | MAE vs burning_now | Burning Rate |
|---|---:|---:|---:|
| [0.0, 0.25) | 22 | 0.1813 | 0.0909 |
| [0.25, 0.50) | 194 | 0.2560 | 0.0876 |
| [0.50, 0.75) | 685 | 0.2513 | 0.0876 |
| [0.75, 1.00] | 1251 | 0.2333 | 0.0711 |

## Observation Tempering Sweep (150 particles)

| Tempering | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss | aff AUC | burn AUC |
|---:|---:|---:|---:|---:|---:|---:|
| 0.015 | 0.9425 | 0.5567 | 0.0428 | 0.1430 | 0.9892 | 0.9391 |
| 0.03 | 0.9429 | 0.5715 | 0.0429 | 0.1434 | 0.9891 | 0.9389 |
| 0.05 | 0.9440 | 0.5684 | 0.0432 | 0.1443 | 0.9889 | 0.9400 |
| 0.08 | 0.9415 | 0.5567 | 0.0437 | 0.1527 | 0.9881 | 0.9376 |
| 0.15 | 0.9359 | 0.5517 | 0.0459 | 0.1737 | 0.9871 | 0.9272 |
| 0.25 | 0.9264 | 0.5383 | 0.0473 | 0.2015 | 0.9842 | 0.9112 |
