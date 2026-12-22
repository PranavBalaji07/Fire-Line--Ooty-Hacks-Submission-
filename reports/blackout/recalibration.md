# Phase D: Per-Horizon LOCO Forecast Recalibration & Thresholds (CAL01)

Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Base forecasts: Phase C hybrid assimilation (`N=600`, LOCO cross-fitted smooth obs model). Selected recalibrator: **`n3:raw, n6:logit_shrunk, burn:raw, aff:logit`**.

> Single-scenario caveat: recalibration coefficients and thresholds are fitted on `CAL01` only (via LOCO across 5 cutoffs). Blind performance may differ.

## D1 & D2: `new_affected_3` (Candidate Set, Out-of-Fold LOCO)

| Method | AUC | PR-AUC | Brier | BSS | LL | Wins (/5) | E[n3]/Obs | F1@0.3 | F1@LOCO thr (mean thr) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Raw (uncalibrated) | 0.9488 | 0.4957 | 0.0482 | 0.2749 | 0.1485 | 0/5 | 514/897 | 0.424 | 0.564 (0.12) |
| Logit (keepZero=true, l2=0) | 0.9471 | 0.4819 | 0.0444 | 0.3325 | 0.1368 | 3/5 | 895/897 | 0.545 | 0.562 (0.25) |
| Logit (eps=1e-4, keepZero=false) | 0.9467 | 0.4841 | 0.0444 | 0.3331 | 0.1361 | 3/5 | 897/897 | 0.545 | 0.562 (0.25) |
| Shrunken logit (keepZero=true, l2=50) | 0.9472 | 0.4850 | 0.0444 | 0.3328 | 0.1368 | 3/5 | 859/897 | 0.545 | 0.549 (0.26) |
| Isotonic PAV (minBin=60) | 0.9455 | 0.4564 | 0.0450 | 0.3227 | 0.1384 | 3/5 | 894/897 | 0.549 | 0.551 (0.28) |

## D1 & D2: `new_affected_6` (Candidate Set, Out-of-Fold LOCO)

| Method | AUC | PR-AUC | Brier | BSS | LL | Wins (/5) | E[n6]/Obs | F1@0.3 | F1@LOCO thr (mean thr) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Raw (uncalibrated) | 0.9481 | 0.6699 | 0.0678 | 0.4199 | 0.2047 | 0/5 | 1191/1693 | 0.656 | 0.683 (0.2) |
| Logit (keepZero=true, l2=0) | 0.9461 | 0.6583 | 0.0634 | 0.4576 | 0.1935 | 4/5 | 1695/1693 | 0.681 | 0.679 (0.34) |
| Logit (eps=1e-4, keepZero=false) | 0.9454 | 0.6589 | 0.0634 | 0.4576 | 0.1922 | 3/5 | 1699/1693 | 0.681 | 0.678 (0.35) |
| Shrunken logit (keepZero=true, l2=50) | 0.9463 | 0.6599 | 0.0633 | 0.4584 | 0.1931 | 4/5 | 1658/1693 | 0.685 | 0.681 (0.34) |
| Isotonic PAV (minBin=60) | 0.9449 | 0.6399 | 0.0639 | 0.4535 | 0.1951 | 4/5 | 1687/1693 | 0.676 | 0.682 (0.35) |

Current-state recalibration check: `burning_now` 0.1312 -> 0.1312 (3/5); `affected_now` 0.1126 -> 0.1088 (5/5).

## D3: Near-Front (`<= 2 cells`) Reliability by Land Cover (cutoffs 54 & 66)

| Land cover | Cutoff | n | Observed | Pred before | Pred after |
|---|---:|---:|---:|---:|---:|
| forest | 54 | 243 | 0.712 | 0.355 | 0.436 |
| grass | 54 | 132 | 0.720 | 0.357 | 0.440 |
| shrub | 54 | 116 | 0.655 | 0.352 | 0.428 |
| forest | 66 | 223 | 0.758 | 0.330 | 0.400 |
| grass | 66 | 123 | 0.732 | 0.358 | 0.417 |
| shrub | 66 | 135 | 0.719 | 0.349 | 0.418 |
