# PS1 The Blackout: Wind Shift - CAL01 Evaluation

Data source: `benchmark` - **ORGANISER BENCHMARK (synthetic)** (brief states "Synthetic benchmark only").
Particles: 1200. Assimilation mode: `local`. Calibrated parameters (in-sample on CAL01): burnDuration=6, speedScale=-0.15, windUncertaintyScale=1, obsTempering=0.05.

> Note: CAL01 is the sole scenario with ground truth. Primary forecast metrics use the **candidate set** (`burnable && !affected_now`, pooled n=12,520 cell-cutoffs). Pooled all-4,096 metrics are included below as a secondary table. Volatile timings are omitted from committed JSON.

## Primary Table: Candidate-Set Forecast Metrics (`burnable && !affected_now`)

| Method | n3 AUC | n3 PR | n3 Brier | n3 BSS | n3 LL | E[n3]/Obs | n6 AUC | n6 PR | n6 Brier | n6 BSS | n6 LL | E[n6]/Obs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5000 | 0.0716 | 0.0716 | -0.0772 | 0.9898 | 0/897 | 0.5000 | 0.1352 | 0.1352 | -0.1564 | 1.8682 | 0/1693 |
| 2. Thermal-only spatial smoothing (no physics) | 0.6679 | 0.1598 | 0.0656 | 0.0133 | 0.2526 | 1075/897 | 0.6949 | 0.2916 | 0.1144 | 0.0217 | 0.3848 | 1424/1693 |
| 3. Physics-only ensemble | 0.8957 | 0.3090 | 0.0564 | 0.1519 | 0.1815 | 574/897 | 0.8960 | 0.4618 | 0.0876 | 0.2507 | 0.2608 | 1263/1693 |
| 4. Legacy global PF (s=-0.20, 5-bin) | 0.9426 | 0.4654 | 0.0497 | 0.2530 | 0.1547 | 512/897 | 0.9430 | 0.6439 | 0.0703 | 0.3990 | 0.2142 | 1184/1693 |
| 5. Hybrid assimilation (local, LOCO obs, raw) | 0.9489 | 0.4984 | 0.0481 | 0.2772 | 0.1476 | 524/897 | 0.9476 | 0.6696 | 0.0678 | 0.4199 | 0.2052 | 1201/1693 |
| 6. Hybrid assimilation + gated recal (local) | 0.9489 | 0.4984 | 0.0481 | 0.2772 | 0.1476 | 524/897 | 0.9425 | 0.6460 | 0.0655 | 0.4397 | 0.1984 | 1644/1693 |
| 7. Hybrid assimilation (wind uncertainty OFF) | 0.9495 | 0.5039 | 0.0480 | 0.2787 | 0.1488 | 511/897 | 0.9470 | 0.6603 | 0.0683 | 0.4157 | 0.2092 | 1183/1693 |
| 8. Global PF (quality_hint weighting) | 0.9336 | 0.4443 | 0.0511 | 0.2321 | 0.1602 | 534/897 | 0.9329 | 0.6093 | 0.0746 | 0.3621 | 0.2251 | 1207/1693 |

Assessment: On CAL01 candidate set (in-sample calibration, n=12520 cell-cutoffs), full assimilation (local) improves new_affected_6 log loss by 0.0624 (0.2608 -> 0.1984) and PR-AUC by +0.1842 (0.4618 -> 0.646) over physics-only. Because CAL01 is the sole truth scenario, these scores are in-sample and blind performance may differ.

## Candidate-Set Per-Cutoff Metrics (Full Assimilation vs Physics-Only)

| Cutoff | Method | n3 AUC | n3 PR | n3 LL | n3 BSS | E[n3]/Obs | n6 AUC | n6 PR | n6 LL | n6 BSS | E[n6]/Obs |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 18 | physics_only | 0.9867 | 0.5945 | 0.0403 | 0.3290 | 62/73 | 0.9865 | 0.7341 | 0.0650 | 0.5128 | 149/172 |
| 18 | assim_full | 0.9897 | 0.6241 | 0.0370 | 0.3642 | 51/73 | 0.9892 | 0.7885 | 0.0589 | 0.5766 | 184/172 |
| 18 | assim_no_wind_unc | 0.9901 | 0.6372 | 0.0366 | 0.3709 | 52/73 | 0.9894 | 0.7908 | 0.0593 | 0.5531 | 131/172 |
| 18 | assim_quality_hint | 0.9880 | 0.5942 | 0.0385 | 0.3498 | 58/73 | 0.9886 | 0.7690 | 0.0610 | 0.5425 | 142/172 |
| 30 | physics_only | 0.9545 | 0.3295 | 0.0888 | 0.2282 | 109/127 | 0.9550 | 0.5321 | 0.1390 | 0.3804 | 252/275 |
| 30 | assim_full | 0.9717 | 0.4468 | 0.0768 | 0.3085 | 94/127 | 0.9690 | 0.6779 | 0.1201 | 0.4810 | 310/275 |
| 30 | assim_no_wind_unc | 0.9712 | 0.4467 | 0.0774 | 0.3051 | 93/127 | 0.9711 | 0.6912 | 0.1182 | 0.4820 | 224/275 |
| 30 | assim_quality_hint | 0.9676 | 0.4532 | 0.0799 | 0.2934 | 100/127 | 0.9674 | 0.6571 | 0.1230 | 0.4601 | 236/275 |
| 42 | physics_only | 0.8868 | 0.3405 | 0.2082 | 0.1667 | 153/229 | 0.8465 | 0.3934 | 0.3252 | 0.1791 | 345/415 |
| 42 | assim_full | 0.9320 | 0.5418 | 0.1909 | 0.2783 | 126/229 | 0.8940 | 0.5666 | 0.2908 | 0.3014 | 416/415 |
| 42 | assim_no_wind_unc | 0.9338 | 0.5645 | 0.1916 | 0.2872 | 123/229 | 0.9005 | 0.5878 | 0.3112 | 0.3141 | 300/415 |
| 42 | assim_quality_hint | 0.9261 | 0.5451 | 0.1934 | 0.2625 | 127/229 | 0.8928 | 0.5789 | 0.3036 | 0.2948 | 305/415 |
| 54 | physics_only | 0.7274 | 0.1963 | 0.3427 | 0.0285 | 165/226 | 0.7350 | 0.3515 | 0.4843 | 0.0690 | 347/422 |
| 54 | assim_full | 0.8904 | 0.4464 | 0.2572 | 0.2066 | 142/226 | 0.8833 | 0.6242 | 0.3387 | 0.3508 | 449/422 |
| 54 | assim_no_wind_unc | 0.8859 | 0.4207 | 0.2656 | 0.1912 | 137/226 | 0.8888 | 0.6082 | 0.3477 | 0.3228 | 317/422 |
| 54 | assim_quality_hint | 0.8211 | 0.3018 | 0.3020 | 0.1059 | 153/226 | 0.8313 | 0.4949 | 0.4078 | 0.2071 | 331/422 |
| 66 | physics_only | 0.6739 | 0.3752 | 0.6627 | -0.0846 | 86/242 | 0.6982 | 0.6008 | 0.8293 | -0.1438 | 171/409 |
| 66 | assim_full | 0.8413 | 0.5264 | 0.4875 | 0.0989 | 111/242 | 0.8666 | 0.7452 | 0.4818 | 0.3059 | 285/409 |
| 66 | assim_no_wind_unc | 0.8557 | 0.5411 | 0.4849 | 0.1122 | 107/242 | 0.8922 | 0.7745 | 0.5529 | 0.1926 | 211/409 |
| 66 | assim_quality_hint | 0.8137 | 0.4968 | 0.5421 | 0.0362 | 96/242 | 0.8473 | 0.7443 | 0.6419 | 0.0784 | 193/409 |

## Reliability Table: `assim_full` Candidate-Set `new_affected_6`

| Mean Pred | Obs Freq | Count |
|---:|---:|---:|
| 0.0065 | 0.0069 | 8925 |
| 0.1460 | 0.1533 | 548 |
| 0.2492 | 0.2792 | 505 |
| 0.3500 | 0.3710 | 558 |
| 0.4496 | 0.4990 | 517 |
| 0.5515 | 0.5407 | 540 |
| 0.6479 | 0.6695 | 472 |
| 0.7474 | 0.7159 | 352 |
| 0.8288 | 0.7864 | 103 |

Near-front (distance <= 2 cells, n=1890): baseRate=0.7233, E[n6]=891/1367, LL=0.7208, Brier=0.2538, BSS=-0.2682.

## Distance-to-Front Breakdown (`assim_full`, `new_affected_6`)

| Distance | Candidate Count | Observed New6 | Mean Pred | Missed (p < 0.1) Share |
|---|---:|---:|---:|---:|
| d=1 | 1104 | 868 | 0.4416 | 2.5% |
| d=2 | 786 | 499 | 0.5132 | 2.6% |
| d=3 | 697 | 232 | 0.4290 | 6.9% |
| d>=4 | 9933 | 94 | 0.0457 | 11.7% |

## Secondary Table: All-4,096 Pooled Metrics (5 cutoffs x 4,096 = 20,480 rows)

| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss |
|---|---:|---:|---:|---:|
| 1. Persistence baseline (no physics) | 0.5736 | 0.2001 | 0.1161 | 0.9513 |
| 2. Thermal-only spatial smoothing (no physics) | 0.7162 | 0.2972 | 0.0902 | 0.3181 |
| 3. Physics-only ensemble | 0.9321 | 0.5057 | 0.0466 | 0.1493 |
| 4. Legacy global PF (s=-0.20, 5-bin) | 0.9547 | 0.6006 | 0.0397 | 0.1276 |
| 5. Hybrid assimilation (local, LOCO obs, raw) | 0.9586 | 0.6249 | 0.0384 | 0.1234 |
| 6. Hybrid assimilation + gated recal (local) | 0.9583 | 0.6220 | 0.0392 | 0.1253 |
| 7. Hybrid assimilation (wind uncertainty OFF) | 0.9571 | 0.6180 | 0.0388 | 0.1252 |
| 8. Global PF (quality_hint weighting) | 0.9495 | 0.5850 | 0.0415 | 0.1329 |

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
| physics_only | burning_now | 0.9258 | 0.4043 | 0.0495 | 0.2447 | 0.1539 | 0.5 | 0.2535 | 0.4575 | 0.1753 |
| physics_only | affected_now | 0.9874 | 0.9748 | 0.0427 | 0.8092 | 0.1384 | 0.5 | 0.9140 | 0.8852 | 0.9447 |
| physics_only | new_affected_3 | 0.9040 | 0.2472 | 0.0362 | 0.1365 | 0.1238 | 0.3 | 0.1614 | 0.3393 | 0.1059 |
| physics_only | new_affected_6 | 0.9112 | 0.3964 | 0.0580 | 0.2348 | 0.1812 | 0.3 | 0.4486 | 0.4027 | 0.5062 |
| assim_legacy_global | burning_now | 0.9526 | 0.5412 | 0.0421 | 0.3573 | 0.1299 | 0.5 | 0.4640 | 0.5767 | 0.3881 |
| assim_legacy_global | affected_now | 0.9918 | 0.9833 | 0.0340 | 0.8480 | 0.1129 | 0.5 | 0.9283 | 0.9372 | 0.9196 |
| assim_legacy_global | new_affected_3 | 0.9348 | 0.3429 | 0.0331 | 0.2098 | 0.1103 | 0.3 | 0.3325 | 0.4025 | 0.2832 |
| assim_legacy_global | new_affected_6 | 0.9398 | 0.5349 | 0.0498 | 0.3435 | 0.1574 | 0.3 | 0.5509 | 0.4754 | 0.6551 |
| assim_hybrid_raw | burning_now | 0.9564 | 0.5764 | 0.0404 | 0.3833 | 0.1256 | 0.5 | 0.4971 | 0.6090 | 0.4200 |
| assim_hybrid_raw | affected_now | 0.9925 | 0.9852 | 0.0326 | 0.8543 | 0.1088 | 0.5 | 0.9327 | 0.9416 | 0.9240 |
| assim_hybrid_raw | new_affected_3 | 0.9413 | 0.3761 | 0.0322 | 0.2323 | 0.1064 | 0.3 | 0.3707 | 0.4492 | 0.3155 |
| assim_hybrid_raw | new_affected_6 | 0.9440 | 0.5619 | 0.0483 | 0.3630 | 0.1527 | 0.3 | 0.5709 | 0.4917 | 0.6804 |
| assim_full | burning_now | 0.9564 | 0.5764 | 0.0404 | 0.3833 | 0.1256 | 0.5 | 0.4971 | 0.6090 | 0.4200 |
| assim_full | affected_now | 0.9925 | 0.9852 | 0.0326 | 0.8543 | 0.1088 | 0.5 | 0.9327 | 0.9416 | 0.9240 |
| assim_full | new_affected_3 | 0.9413 | 0.3761 | 0.0322 | 0.2323 | 0.1064 | 0.3 | 0.3707 | 0.4492 | 0.3155 |
| assim_full | new_affected_6 | 0.9431 | 0.5504 | 0.0515 | 0.3215 | 0.1605 | 0.3 | 0.5580 | 0.4202 | 0.8305 |
| assim_no_wind_unc | burning_now | 0.9547 | 0.5701 | 0.0409 | 0.3758 | 0.1277 | 0.5 | 0.4904 | 0.6004 | 0.4144 |
| assim_no_wind_unc | affected_now | 0.9926 | 0.9857 | 0.0330 | 0.8526 | 0.1093 | 0.5 | 0.9311 | 0.9446 | 0.9179 |
| assim_no_wind_unc | new_affected_3 | 0.9399 | 0.3732 | 0.0322 | 0.2304 | 0.1076 | 0.3 | 0.3741 | 0.4398 | 0.3255 |
| assim_no_wind_unc | new_affected_6 | 0.9411 | 0.5429 | 0.0492 | 0.3517 | 0.1563 | 0.3 | 0.5667 | 0.4876 | 0.6763 |
| assim_quality_hint | burning_now | 0.9458 | 0.5107 | 0.0443 | 0.3237 | 0.1369 | 0.5 | 0.4322 | 0.5479 | 0.3569 |
| assim_quality_hint | affected_now | 0.9904 | 0.9811 | 0.0362 | 0.8384 | 0.1185 | 0.5 | 0.9261 | 0.9224 | 0.9299 |
| assim_quality_hint | new_affected_3 | 0.9286 | 0.3373 | 0.0337 | 0.1953 | 0.1131 | 0.3 | 0.3217 | 0.4286 | 0.2575 |
| assim_quality_hint | new_affected_6 | 0.9331 | 0.5111 | 0.0519 | 0.3152 | 0.1632 | 0.3 | 0.5233 | 0.4522 | 0.6208 |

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
