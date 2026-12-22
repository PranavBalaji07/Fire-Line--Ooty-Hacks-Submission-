# PS1 The Blackout: Wind Shift - CAL01 Evaluation

Data source: `benchmark` - **ORGANISER BENCHMARK (synthetic)** (brief states "Synthetic benchmark only").
Particles: 600. Assimilation mode: `local`. Calibrated parameters (in-sample on CAL01): burnDuration=6, speedScale=-0.15, windUncertaintyScale=1, obsTempering=0.05.

> Note: CAL01 is the sole scenario with ground truth. Primary forecast metrics use the **candidate set** (`burnable && !affected_now`, pooled n=12,520 cell-cutoffs). Pooled all-4,096 metrics are included below as a secondary table. Volatile timings are omitted from committed JSON.

## Primary Table: Candidate-Set Forecast Metrics (`burnable && !affected_now`)

| Method | n3 AUC | n3 PR | n3 Brier | n3 BSS | n3 LL | E[n3]/Obs | n6 AUC | n6 PR | n6 Brier | n6 BSS | n6 LL | E[n6]/Obs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5000 | 0.0716 | 0.0716 | -0.0772 | 0.9898 | 0/897 | 0.5000 | 0.1352 | 0.1352 | -0.1564 | 1.8682 | 0/1693 |
| 2. Thermal-only spatial smoothing (no physics) | 0.6679 | 0.1598 | 0.0656 | 0.0133 | 0.2526 | 1075/897 | 0.6949 | 0.2916 | 0.1144 | 0.0217 | 0.3848 | 1424/1693 |
| 3. Physics-only ensemble | 0.8953 | 0.3148 | 0.0564 | 0.1521 | 0.1818 | 574/897 | 0.8957 | 0.4640 | 0.0876 | 0.2507 | 0.2617 | 1262/1693 |
| 4. Legacy global PF (s=-0.20, 5-bin) | 0.9416 | 0.4680 | 0.0496 | 0.2539 | 0.1559 | 517/897 | 0.9402 | 0.6424 | 0.0711 | 0.3919 | 0.2206 | 1184/1693 |
| 5. Hybrid assimilation (local, LOCO obs, raw) | 0.9488 | 0.4957 | 0.0482 | 0.2749 | 0.1485 | 514/897 | 0.9481 | 0.6699 | 0.0678 | 0.4199 | 0.2047 | 1192/1693 |
| 6. Hybrid assimilation + gated recal (local) | 0.9488 | 0.4957 | 0.0482 | 0.2749 | 0.1485 | 514/897 | 0.9433 | 0.6473 | 0.0652 | 0.4426 | 0.1972 | 1623/1693 |
| 7. Hybrid assimilation (wind uncertainty OFF) | 0.9522 | 0.5298 | 0.0476 | 0.2840 | 0.1483 | 487/897 | 0.9517 | 0.6968 | 0.0666 | 0.4306 | 0.2036 | 1142/1693 |
| 8. Global PF (quality_hint weighting) | 0.9323 | 0.4335 | 0.0513 | 0.2291 | 0.1627 | 528/897 | 0.9316 | 0.5982 | 0.0752 | 0.3572 | 0.2293 | 1203/1693 |

Assessment: On CAL01 candidate set (in-sample calibration, n=12520 cell-cutoffs), full assimilation (local) improves new_affected_6 log loss by 0.0645 (0.2617 -> 0.1972) and PR-AUC by +0.1833 (0.464 -> 0.6473) over physics-only. Because CAL01 is the sole truth scenario, these scores are in-sample and blind performance may differ.

## Candidate-Set Per-Cutoff Metrics (Full Assimilation vs Physics-Only)

| Cutoff | Method | n3 AUC | n3 PR | n3 LL | n3 BSS | E[n3]/Obs | n6 AUC | n6 PR | n6 LL | n6 BSS | E[n6]/Obs |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 18 | physics_only | 0.9862 | 0.5909 | 0.0404 | 0.3277 | 62/73 | 0.9859 | 0.7155 | 0.0656 | 0.5071 | 150/172 |
| 18 | assim_full | 0.9897 | 0.6278 | 0.0369 | 0.3668 | 51/73 | 0.9891 | 0.7852 | 0.0586 | 0.5770 | 184/172 |
| 18 | assim_no_wind_unc | 0.9897 | 0.6256 | 0.0368 | 0.3698 | 52/73 | 0.9893 | 0.7828 | 0.0591 | 0.5548 | 132/172 |
| 18 | assim_quality_hint | 0.9879 | 0.5930 | 0.0385 | 0.3501 | 58/73 | 0.9884 | 0.7673 | 0.0611 | 0.5414 | 143/172 |
| 30 | physics_only | 0.9548 | 0.3457 | 0.0884 | 0.2303 | 108/127 | 0.9560 | 0.5489 | 0.1376 | 0.3869 | 250/275 |
| 30 | assim_full | 0.9713 | 0.4425 | 0.0768 | 0.3072 | 94/127 | 0.9679 | 0.6650 | 0.1215 | 0.4727 | 310/275 |
| 30 | assim_no_wind_unc | 0.9724 | 0.4603 | 0.0764 | 0.3140 | 92/127 | 0.9720 | 0.6928 | 0.1171 | 0.4886 | 221/275 |
| 30 | assim_quality_hint | 0.9676 | 0.4651 | 0.0799 | 0.2948 | 100/127 | 0.9678 | 0.6570 | 0.1229 | 0.4619 | 235/275 |
| 42 | physics_only | 0.8860 | 0.3409 | 0.2082 | 0.1660 | 154/229 | 0.8457 | 0.3941 | 0.3282 | 0.1760 | 346/415 |
| 42 | assim_full | 0.9400 | 0.5907 | 0.1835 | 0.2974 | 121/229 | 0.9086 | 0.6282 | 0.2715 | 0.3567 | 407/415 |
| 42 | assim_no_wind_unc | 0.9383 | 0.5941 | 0.1873 | 0.2947 | 122/229 | 0.9094 | 0.6193 | 0.2932 | 0.3428 | 299/415 |
| 42 | assim_quality_hint | 0.9205 | 0.5056 | 0.2020 | 0.2569 | 131/229 | 0.8873 | 0.5542 | 0.3207 | 0.2864 | 314/415 |
| 54 | physics_only | 0.7245 | 0.1970 | 0.3440 | 0.0285 | 165/226 | 0.7340 | 0.3524 | 0.4856 | 0.0700 | 346/422 |
| 54 | assim_full | 0.8730 | 0.3859 | 0.2719 | 0.1688 | 142/226 | 0.8663 | 0.5551 | 0.3586 | 0.2998 | 436/422 |
| 54 | assim_no_wind_unc | 0.9114 | 0.5151 | 0.2543 | 0.2222 | 121/226 | 0.9184 | 0.7340 | 0.3204 | 0.3851 | 290/422 |
| 54 | assim_quality_hint | 0.8292 | 0.3037 | 0.2972 | 0.1150 | 151/226 | 0.8354 | 0.4991 | 0.4030 | 0.2120 | 332/422 |
| 66 | physics_only | 0.6780 | 0.3810 | 0.6647 | -0.0839 | 85/242 | 0.7001 | 0.5985 | 0.8328 | -0.1441 | 170/409 |
| 66 | assim_full | 0.8530 | 0.5536 | 0.4921 | 0.1074 | 105/242 | 0.8736 | 0.7605 | 0.4780 | 0.3206 | 286/409 |
| 66 | assim_no_wind_unc | 0.8491 | 0.5401 | 0.5146 | 0.0883 | 101/242 | 0.8840 | 0.7730 | 0.5864 | 0.1484 | 200/409 |
| 66 | assim_quality_hint | 0.8151 | 0.4935 | 0.5609 | 0.0178 | 89/242 | 0.8551 | 0.7508 | 0.6592 | 0.0530 | 180/409 |

## Reliability Table: `assim_full` Candidate-Set `new_affected_6`

| Mean Pred | Obs Freq | Count |
|---:|---:|---:|
| 0.0063 | 0.0067 | 8972 |
| 0.1468 | 0.1640 | 567 |
| 0.2475 | 0.2954 | 501 |
| 0.3526 | 0.3830 | 530 |
| 0.4496 | 0.4880 | 500 |
| 0.5498 | 0.5669 | 508 |
| 0.6478 | 0.6688 | 459 |
| 0.7453 | 0.7127 | 355 |
| 0.8276 | 0.7619 | 126 |
| 0.9080 | 0.5000 | 2 |

Near-front (distance <= 2 cells, n=1890): baseRate=0.7233, E[n6]=893/1367, LL=0.7151, Brier=0.2527, BSS=-0.2626.

## Distance-to-Front Breakdown (`assim_full`, `new_affected_6`)

| Distance | Candidate Count | Observed New6 | Mean Pred | Missed (p < 0.1) Share |
|---|---:|---:|---:|---:|
| d=1 | 1104 | 868 | 0.4459 | 2.3% |
| d=2 | 786 | 499 | 0.5099 | 2.0% |
| d=3 | 697 | 232 | 0.4177 | 6.5% |
| d>=4 | 9933 | 94 | 0.0442 | 16.0% |

## Secondary Table: All-4,096 Pooled Metrics (5 cutoffs x 4,096 = 20,480 rows)

| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss |
|---|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5736 | 0.2001 | 0.1161 | 0.9513 |
| 2. Thermal-only spatial smoothing (no physics) | 0.7162 | 0.2972 | 0.0902 | 0.3181 |
| 3. Physics-only ensemble | 0.9316 | 0.5061 | 0.0467 | 0.1498 |
| 4. Legacy global PF (s=-0.20, 5-bin) | 0.9542 | 0.6004 | 0.0400 | 0.1295 |
| 5. Hybrid assimilation (local, LOCO obs, raw) | 0.9585 | 0.6240 | 0.0383 | 0.1228 |
| 6. Hybrid assimilation + gated recal (local) | 0.9583 | 0.6213 | 0.0390 | 0.1246 |
| 7. Hybrid assimilation (wind uncertainty OFF) | 0.9572 | 0.6174 | 0.0390 | 0.1253 |
| 8. Global PF (quality_hint weighting) | 0.9467 | 0.5732 | 0.0424 | 0.1368 |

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
| physics_only | burning_now | 0.9251 | 0.4013 | 0.0496 | 0.2426 | 0.1544 | 0.5 | 0.2493 | 0.4396 | 0.1739 |
| physics_only | affected_now | 0.9873 | 0.9741 | 0.0428 | 0.8089 | 0.1388 | 0.5 | 0.9141 | 0.8852 | 0.9449 |
| physics_only | new_affected_3 | 0.9033 | 0.2514 | 0.0362 | 0.1362 | 0.1241 | 0.3 | 0.1714 | 0.3377 | 0.1148 |
| physics_only | new_affected_6 | 0.9106 | 0.3978 | 0.0581 | 0.2343 | 0.1818 | 0.3 | 0.4461 | 0.4010 | 0.5027 |
| assim_legacy_global | burning_now | 0.9522 | 0.5367 | 0.0422 | 0.3562 | 0.1313 | 0.5 | 0.4811 | 0.5802 | 0.4109 |
| assim_legacy_global | affected_now | 0.9912 | 0.9825 | 0.0348 | 0.8446 | 0.1160 | 0.5 | 0.9289 | 0.9338 | 0.9241 |
| assim_legacy_global | new_affected_3 | 0.9348 | 0.3472 | 0.0330 | 0.2112 | 0.1105 | 0.3 | 0.3447 | 0.4051 | 0.2999 |
| assim_legacy_global | new_affected_6 | 0.9385 | 0.5350 | 0.0499 | 0.3414 | 0.1600 | 0.3 | 0.5583 | 0.4864 | 0.6551 |
| assim_hybrid_raw | burning_now | 0.9572 | 0.5836 | 0.0401 | 0.3880 | 0.1246 | 0.5 | 0.5062 | 0.6050 | 0.4352 |
| assim_hybrid_raw | affected_now | 0.9928 | 0.9856 | 0.0323 | 0.8559 | 0.1070 | 0.5 | 0.9337 | 0.9456 | 0.9222 |
| assim_hybrid_raw | new_affected_3 | 0.9401 | 0.3705 | 0.0323 | 0.2281 | 0.1069 | 0.3 | 0.3810 | 0.4332 | 0.3400 |
| assim_hybrid_raw | new_affected_6 | 0.9439 | 0.5565 | 0.0486 | 0.3597 | 0.1526 | 0.3 | 0.5645 | 0.4871 | 0.6710 |
| assim_full | burning_now | 0.9572 | 0.5836 | 0.0401 | 0.3880 | 0.1246 | 0.5 | 0.5062 | 0.6050 | 0.4352 |
| assim_full | affected_now | 0.9928 | 0.9856 | 0.0323 | 0.8559 | 0.1070 | 0.5 | 0.9337 | 0.9456 | 0.9222 |
| assim_full | new_affected_3 | 0.9401 | 0.3705 | 0.0323 | 0.2281 | 0.1069 | 0.3 | 0.3810 | 0.4332 | 0.3400 |
| assim_full | new_affected_6 | 0.9432 | 0.5454 | 0.0515 | 0.3213 | 0.1597 | 0.3 | 0.5572 | 0.4214 | 0.8222 |
| assim_no_wind_unc | burning_now | 0.9549 | 0.5513 | 0.0414 | 0.3680 | 0.1274 | 0.5 | 0.4806 | 0.5931 | 0.4040 |
| assim_no_wind_unc | affected_now | 0.9924 | 0.9848 | 0.0337 | 0.8494 | 0.1112 | 0.5 | 0.9293 | 0.9500 | 0.9095 |
| assim_no_wind_unc | new_affected_3 | 0.9392 | 0.3744 | 0.0323 | 0.2297 | 0.1080 | 0.3 | 0.3757 | 0.4401 | 0.3278 |
| assim_no_wind_unc | new_affected_6 | 0.9425 | 0.5590 | 0.0487 | 0.3581 | 0.1544 | 0.3 | 0.5627 | 0.4895 | 0.6615 |
| assim_quality_hint | burning_now | 0.9426 | 0.5021 | 0.0451 | 0.3108 | 0.1405 | 0.5 | 0.4161 | 0.5254 | 0.3444 |
| assim_quality_hint | affected_now | 0.9898 | 0.9800 | 0.0375 | 0.8325 | 0.1236 | 0.5 | 0.9215 | 0.9220 | 0.9211 |
| assim_quality_hint | new_affected_3 | 0.9250 | 0.3203 | 0.0341 | 0.1869 | 0.1154 | 0.3 | 0.3045 | 0.3957 | 0.2475 |
| assim_quality_hint | new_affected_6 | 0.9296 | 0.4903 | 0.0530 | 0.3013 | 0.1676 | 0.3 | 0.5165 | 0.4407 | 0.6237 |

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
| 0.015 | 0.9383 | 0.1782 | 0.2552 | 0.5267 | 0.9882 | 0.9344 |
| 0.03 | 0.9461 | 0.1687 | 0.2364 | 0.5867 | 0.9897 | 0.9436 |
| 0.05 | 0.9500 | 0.1619 | 0.2244 | 0.6011 | 0.9908 | 0.9481 |
| 0.08 | 0.9405 | 0.1894 | 0.2519 | 0.6138 | 0.9876 | 0.9386 |
| 0.15 | 0.9366 | 0.1792 | 0.2393 | 0.6074 | 0.9796 | 0.9162 |
| 0.25 | 0.9113 | 0.2628 | 0.3468 | 0.5545 | 0.9792 | 0.8948 |
