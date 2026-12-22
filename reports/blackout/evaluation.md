# PS1 The Blackout: Wind Shift - CAL01 Evaluation

Data source: `benchmark` - **ORGANISER BENCHMARK (synthetic)** (brief states "Synthetic benchmark only").
Particles: 300. Assimilation mode: `global`. Calibrated parameters (in-sample on CAL01): burnDuration=6, speedScale=-0.2, windUncertaintyScale=1, obsTempering=0.05.

> Note: CAL01 is the sole scenario with ground truth. Primary forecast metrics use the **candidate set** (`burnable && !affected_now`, pooled n=11,520 cell-cutoffs). Pooled all-4,096 metrics are included below as a secondary table. Volatile timings are omitted from committed JSON.

## Primary Table: Candidate-Set Forecast Metrics (`burnable && !affected_now`)

| Method | n3 AUC | n3 PR | n3 Brier | n3 BSS | n3 LL | E[n3]/Obs | n6 AUC | n6 PR | n6 Brier | n6 BSS | n6 LL | E[n6]/Obs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5000 | 0.0716 | 0.0716 | -0.0772 | 0.9898 | 0/897 | 0.5000 | 0.1352 | 0.1352 | -0.1564 | 1.8682 | 0/1693 |
| 2. Thermal-only spatial smoothing (no physics) | 0.6679 | 0.1598 | 0.0656 | 0.0133 | 0.2526 | 1075/897 | 0.6949 | 0.2916 | 0.1144 | 0.0217 | 0.3848 | 1424/1693 |
| 3. Physics-only ensemble | 0.9136 | 0.3725 | 0.0550 | 0.1737 | 0.1749 | 508/897 | 0.9141 | 0.5259 | 0.0833 | 0.2878 | 0.2482 | 1139/1693 |
| 4. Full assimilation (global) | 0.9353 | 0.4729 | 0.0503 | 0.2442 | 0.1660 | 498/897 | 0.9364 | 0.6410 | 0.0726 | 0.3791 | 0.2326 | 1143/1693 |
| 5. Full assimilation (wind uncertainty OFF) | 0.9405 | 0.4887 | 0.0492 | 0.2598 | 0.1612 | 498/897 | 0.9406 | 0.6575 | 0.0707 | 0.3952 | 0.2265 | 1142/1693 |
| 6. Full assimilation (quality_hint weighting) | 0.9327 | 0.4642 | 0.0509 | 0.2347 | 0.1703 | 482/897 | 0.9316 | 0.6251 | 0.0750 | 0.3587 | 0.2438 | 1108/1693 |

Assessment: On CAL01 candidate set (in-sample calibration, n=12520 cell-cutoffs), full assimilation (global) improves new_affected_6 log loss by 0.0156 (0.2482 -> 0.2326) and PR-AUC by +0.1151 (0.5259 -> 0.641) over physics-only. Because CAL01 is the sole truth scenario, these scores are in-sample and blind performance may differ.

## Candidate-Set Per-Cutoff Metrics (Full Assimilation vs Physics-Only)

| Cutoff | Method | n3 AUC | n3 PR | n3 LL | n3 BSS | E[n3]/Obs | n6 AUC | n6 PR | n6 LL | n6 BSS | E[n6]/Obs |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 18 | physics_only | 0.9875 | 0.6161 | 0.0395 | 0.3358 | 55/73 | 0.9876 | 0.7622 | 0.0637 | 0.5194 | 137/172 |
| 18 | assim_full | 0.9906 | 0.6213 | 0.0369 | 0.3620 | 50/73 | 0.9904 | 0.8043 | 0.0595 | 0.5482 | 125/172 |
| 18 | assim_no_wind_unc | 0.9903 | 0.6259 | 0.0369 | 0.3622 | 50/73 | 0.9904 | 0.8011 | 0.0592 | 0.5516 | 125/172 |
| 18 | assim_quality_hint | 0.9901 | 0.6172 | 0.0376 | 0.3539 | 51/73 | 0.9899 | 0.7945 | 0.0606 | 0.5395 | 127/172 |
| 30 | physics_only | 0.9632 | 0.4392 | 0.0845 | 0.2572 | 93/127 | 0.9645 | 0.6351 | 0.1296 | 0.4225 | 220/275 |
| 30 | assim_full | 0.9726 | 0.5256 | 0.0772 | 0.3150 | 87/127 | 0.9721 | 0.7271 | 0.1185 | 0.4838 | 213/275 |
| 30 | assim_no_wind_unc | 0.9712 | 0.4819 | 0.0778 | 0.3119 | 90/127 | 0.9710 | 0.6907 | 0.1198 | 0.4769 | 214/275 |
| 30 | assim_quality_hint | 0.9706 | 0.5192 | 0.0788 | 0.3046 | 88/127 | 0.9707 | 0.6998 | 0.1206 | 0.4707 | 213/275 |
| 42 | physics_only | 0.9030 | 0.4175 | 0.2061 | 0.1846 | 132/229 | 0.8659 | 0.4477 | 0.3231 | 0.2158 | 303/415 |
| 42 | assim_full | 0.9165 | 0.5813 | 0.2239 | 0.2755 | 114/229 | 0.8889 | 0.6215 | 0.3572 | 0.3159 | 278/415 |
| 42 | assim_no_wind_unc | 0.9159 | 0.5591 | 0.2230 | 0.2600 | 115/229 | 0.8861 | 0.5910 | 0.3577 | 0.2901 | 280/415 |
| 42 | assim_quality_hint | 0.9087 | 0.5575 | 0.2330 | 0.2620 | 116/229 | 0.8730 | 0.5972 | 0.3852 | 0.2911 | 284/415 |
| 54 | physics_only | 0.7707 | 0.2272 | 0.3261 | 0.0573 | 146/226 | 0.7817 | 0.4006 | 0.4507 | 0.1251 | 316/422 |
| 54 | assim_full | 0.8245 | 0.3027 | 0.3087 | 0.0978 | 147/226 | 0.8360 | 0.4995 | 0.4133 | 0.1981 | 324/422 |
| 54 | assim_no_wind_unc | 0.8651 | 0.3687 | 0.2811 | 0.1551 | 141/226 | 0.8704 | 0.5890 | 0.3753 | 0.2823 | 320/422 |
| 54 | assim_quality_hint | 0.8269 | 0.2900 | 0.3068 | 0.0952 | 143/226 | 0.8375 | 0.4844 | 0.4128 | 0.1922 | 312/422 |
| 66 | physics_only | 0.7423 | 0.4306 | 0.6324 | -0.0591 | 81/242 | 0.7703 | 0.6674 | 0.7733 | -0.0956 | 163/409 |
| 66 | assim_full | 0.8288 | 0.5206 | 0.5363 | 0.0664 | 100/242 | 0.8690 | 0.7650 | 0.6016 | 0.1360 | 203/409 |
| 66 | assim_no_wind_unc | 0.8436 | 0.5555 | 0.5266 | 0.0949 | 103/242 | 0.8842 | 0.7814 | 0.5909 | 0.1633 | 204/409 |
| 66 | assim_quality_hint | 0.8475 | 0.5706 | 0.5626 | 0.0510 | 85/242 | 0.8796 | 0.7928 | 0.6595 | 0.0745 | 173/409 |

## Reliability Table: `assim_full` Candidate-Set `new_affected_6`

| Mean Pred | Obs Freq | Count |
|---:|---:|---:|
| 0.0066 | 0.0192 | 9529 |
| 0.1489 | 0.3102 | 719 |
| 0.2482 | 0.4073 | 599 |
| 0.3489 | 0.5088 | 509 |
| 0.4485 | 0.6000 | 425 |
| 0.5491 | 0.6829 | 369 |
| 0.6488 | 0.7373 | 236 |
| 0.7400 | 0.7586 | 116 |
| 0.8215 | 0.8333 | 18 |

Near-front (distance <= 2 cells, n=1890): baseRate=0.7233, E[n6]=640/1367, LL=0.9967, Brier=0.3347, BSS=-0.6721.

## Distance-to-Front Breakdown (`assim_full`, `new_affected_6`)

| Distance | Candidate Count | Observed New6 | Mean Pred | Missed (p < 0.1) Share |
|---|---:|---:|---:|---:|
| d=1 | 1104 | 868 | 0.3198 | 8.8% |
| d=2 | 786 | 499 | 0.3648 | 8.6% |
| d=3 | 697 | 232 | 0.2931 | 18.1% |
| d>=4 | 9933 | 94 | 0.0301 | 23.4% |

## Secondary Table: All-4,096 Pooled Metrics (5 cutoffs x 4,096 = 20,480 rows)

| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss |
|---|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5736 | 0.2001 | 0.1161 | 0.9513 |
| 2. Thermal-only spatial smoothing (no physics) | 0.7162 | 0.2972 | 0.0902 | 0.3181 |
| 3. Physics-only ensemble | 0.9349 | 0.5232 | 0.0457 | 0.1471 |
| 4. Full assimilation (global) | 0.9476 | 0.5899 | 0.0416 | 0.1386 |
| 5. Full assimilation (wind uncertainty OFF) | 0.9511 | 0.6031 | 0.0404 | 0.1346 |
| 6. Full assimilation (quality_hint weighting) | 0.9435 | 0.5774 | 0.0426 | 0.1429 |

## Per-Horizon All-4,096 Metrics

| Method | Horizon | ROC-AUC | PR-AUC | Brier | BSS | Log Loss | Thr | F1 | Prec | Rec |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| persistence | burning_now | 0.5572 | 0.0866 | 0.1270 | -0.9394 | 0.7454 | 0.5 | 0.1304 | 0.1121 | 0.1559 |
| persistence | affected_now | 0.7372 | 0.5875 | 0.2109 | 0.0578 | 1.3127 | 0.5 | 0.4986 | 0.6592 | 0.4009 |
| persistence | new_affected_3 | 0.5000 | 0.0438 | 0.0438 | -0.0458 | 0.6051 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| persistence | new_affected_6 | 0.5000 | 0.0827 | 0.0827 | -0.0901 | 1.1421 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | burning_now | 0.7026 | 0.1180 | 0.0850 | -0.2975 | 0.3171 | 0.5 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | affected_now | 0.9304 | 0.8882 | 0.1565 | 0.3012 | 0.4830 | 0.5 | 0.5029 | 0.9667 | 0.3398 |
| thermal_only | new_affected_3 | 0.5972 | 0.0599 | 0.0437 | -0.0430 | 0.1905 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| thermal_only | new_affected_6 | 0.6346 | 0.1227 | 0.0757 | 0.0021 | 0.2817 | 0.3 | 0.0000 | 0.0000 | 0.0000 |
| physics_only | burning_now | 0.9282 | 0.4106 | 0.0487 | 0.2558 | 0.1518 | 0.5 | 0.2414 | 0.4904 | 0.1601 |
| physics_only | affected_now | 0.9875 | 0.9752 | 0.0419 | 0.8128 | 0.1363 | 0.5 | 0.9154 | 0.9081 | 0.9228 |
| physics_only | new_affected_3 | 0.9087 | 0.2773 | 0.0356 | 0.1491 | 0.1221 | 0.3 | 0.1551 | 0.3867 | 0.0970 |
| physics_only | new_affected_6 | 0.9153 | 0.4295 | 0.0565 | 0.2552 | 0.1780 | 0.3 | 0.4609 | 0.4230 | 0.5062 |
| assim_full | burning_now | 0.9453 | 0.5213 | 0.0439 | 0.3294 | 0.1393 | 0.5 | 0.4538 | 0.5563 | 0.3832 |
| assim_full | affected_now | 0.9898 | 0.9796 | 0.0372 | 0.8340 | 0.1275 | 0.5 | 0.9238 | 0.9334 | 0.9144 |
| assim_full | new_affected_3 | 0.9248 | 0.3414 | 0.0336 | 0.1975 | 0.1176 | 0.3 | 0.3388 | 0.4121 | 0.2876 |
| assim_full | new_affected_6 | 0.9307 | 0.5172 | 0.0517 | 0.3187 | 0.1698 | 0.3 | 0.5292 | 0.4638 | 0.6161 |
| assim_no_wind_unc | burning_now | 0.9486 | 0.5394 | 0.0428 | 0.3460 | 0.1354 | 0.5 | 0.4651 | 0.5667 | 0.3943 |
| assim_no_wind_unc | affected_now | 0.9909 | 0.9812 | 0.0354 | 0.8420 | 0.1225 | 0.5 | 0.9284 | 0.9409 | 0.9162 |
| assim_no_wind_unc | new_affected_3 | 0.9303 | 0.3557 | 0.0330 | 0.2130 | 0.1146 | 0.3 | 0.3610 | 0.4323 | 0.3099 |
| assim_no_wind_unc | new_affected_6 | 0.9344 | 0.5362 | 0.0504 | 0.3350 | 0.1659 | 0.3 | 0.5506 | 0.4822 | 0.6415 |
| assim_quality_hint | burning_now | 0.9413 | 0.5071 | 0.0447 | 0.3174 | 0.1431 | 0.5 | 0.4290 | 0.5524 | 0.3507 |
| assim_quality_hint | affected_now | 0.9893 | 0.9788 | 0.0383 | 0.8290 | 0.1299 | 0.5 | 0.9199 | 0.9318 | 0.9084 |
| assim_quality_hint | new_affected_3 | 0.9198 | 0.3279 | 0.0340 | 0.1884 | 0.1208 | 0.3 | 0.3158 | 0.4168 | 0.2542 |
| assim_quality_hint | new_affected_6 | 0.9234 | 0.4956 | 0.0533 | 0.2970 | 0.1779 | 0.3 | 0.5061 | 0.4437 | 0.5889 |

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

| Tempering | Mean AUC | cand n3 LL | cand n6 LL | cand n6 PR | aff AUC | burn AUC |
|---:|---:|---:|---:|---:|---:|---:|
| 0.015 | 0.9425 | 0.1727 | 0.2432 | 0.5878 | 0.9892 | 0.9391 |
| 0.03 | 0.9429 | 0.1706 | 0.2351 | 0.6260 | 0.9891 | 0.9389 |
| 0.05 | 0.9440 | 0.1700 | 0.2427 | 0.6224 | 0.9889 | 0.9400 |
| 0.08 | 0.9415 | 0.1774 | 0.2480 | 0.6363 | 0.9881 | 0.9376 |
| 0.15 | 0.9359 | 0.2007 | 0.2656 | 0.6466 | 0.9871 | 0.9272 |
| 0.25 | 0.9264 | 0.2171 | 0.2862 | 0.6718 | 0.9842 | 0.9112 |
