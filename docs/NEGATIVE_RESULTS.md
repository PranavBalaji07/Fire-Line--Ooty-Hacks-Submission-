# Negative Results and Rejected Experiments

Data source context: all Blackout model experiments below use the organiser-supplied `PS1 The Blackout: Wind Shift` dataset (`source: benchmark`, brief states "Synthetic benchmark only"), with `CAL01` as the sole scenario containing ground truth. Unless explicitly noted, every change had to beat the baseline on **leave-one-cutoff-out (LOCO) candidate-set metrics** (`burnable && !affected_now`, `n = 12,520` cell-cutoffs across `[18, 30, 42, 54, 66]`) on **at least 4 of 5 cutoffs** (or 3 of 4 consecutive 12-step transitions in Phase B). Changes failing the gate were rejected or left opt-in/off.

## 1. Spread-Model Feature Engineering (Audit Verified, Section 3.1)

On the 12,000 deduplicated historical pairwise transitions with 5-fold `GroupKFold` by `scenario_id`:

| Model / feature set | 5-fold CV ROC-AUC | Log loss | Verdict |
|---|---:|---:|---|
| Baseline logistic (5 features) | 0.8322 | 0.3709 | KEPT |
| LightGBM (5 features) | 0.8253 | 0.3769 | REJECTED |
| Asymmetric wind/slope hinges + diagonal flag (audit) | 0.8324 | - | REJECTED (noise) |
| Pairwise interactions (audit) | 0.8319 | - | REJECTED |
| Quadratic / cubic terms (audit) | 0.8320 | - | REJECTED |
| Quadratics + interactions (audit) | 0.8316 | - | REJECTED |

Reason: the historical transitions behave like a logistic generator with noise and near-perfect bin reliability. Richer features and boosted trees do not help.

## 2. Phase B Dynamics Alternatives (`reports/blackout/dynamics_calibration.md`)

Evaluated at `speedScale = -0.15, burnDuration = 6` across 4 consecutive 12-step transitions (`M = 80`) and 5 true-state 6-step cutoffs (`M = 80`):

| Variant | 12-step new12 LL | 12-step burn LL | Combined LL | Wins (/4) | 6-step n6 LL | Wins (/5) | Verdict |
|---|---:|---:|---:|---:|---:|---:|---|
| Baseline: `noisy_or` + `fixed` (dur=6) | 0.1601 | 0.1430 | 0.2316 | - | 0.1127 | - | BASE |
| Neighbour rule: `max` | 0.2092 | 0.1579 | 0.2882 | 0/4 | 0.1343 | 0/5 | REJECTED |
| Neighbour rule: `max` (re-fit `s = +0.15`) | 0.1663 | 0.1422 | 0.2374 | 2/4 | 0.1205 | 0/5 | REJECTED |
| Neighbour rule: `damped (0.85)` | 0.1776 | 0.1512 | 0.2532 | 0/4 | 0.1191 | 0/5 | REJECTED |
| Neighbour rule: `damped (0.85)` (re-fit `s = +0.05`) | 0.1609 | 0.1444 | 0.2331 | 2/4 | 0.1113 | 5/5 | REJECTED (lost 12-step combined gate) |
| Neighbour rule: `damped (0.70)` | 0.2425 | 0.1836 | 0.3343 | 0/4 | 0.1363 | 0/5 | REJECTED |
| Burn dist: `uniform [4, 8]` | 0.1594 | 0.1409 | 0.2298 | 3/4 | 0.1128 | 0/5 | REJECTED (lost 6-step gate) |
| Burn dist: `geometric` (mean=6) | 0.1759 | 0.1707 | 0.2612 | 0/4 | 0.1156 | 0/5 | REJECTED |
| Dynamic moisture `+1.0` (unvalidated by transitions) | 0.1655 | 0.1485 | 0.2398 | 0/4 | 0.1136 | 1/5 | REJECTED |
| Dynamic moisture `+2.0` | 0.1731 | 0.1536 | 0.2499 | 0/4 | 0.1152 | 2/5 | REJECTED |
| Dynamic moisture `-1.0` | 0.1649 | 0.1467 | 0.2383 | 0/4 | 0.1151 | 1/5 | REJECTED |

All alternative rules remain behind optional config fields defaulting to `noisy_or` and `fixed`.

## 3. Phase C Assimilation Designs That Failed (`reports/blackout/assim_ablation.md`)

1. **Pure local assimilation with non-zero prior inflation (`rho = 0.005..0.10`, random flipping):**
   Because thermal readings contain ~5% false-hot outlier spikes in unburned areas, any non-zero prior inflation flipped particles to `BURNING` away from the true front. Those phantom fires then grew for 40+ steps, degrading `new_6` severely:
   - `local_mix_t1` (`rho = 0.02`): `AUC 0.769 / PR 0.288 / LL 0.515` (`t=66: 0.311`).
   - `local_mix_rho0.005`: `AUC 0.871 / PR 0.416 / LL 0.311` (`0/5` cutoffs won).
2. **Pure local assimilation with `rho = 0`, even with coherent selection and `noReignite`:**
   Without global particle weighting, pure cell-wise nudging still lost to the legacy global PF:
   - `loc0_rand_t0.5` (random selection): `0.852 / 0.389 / 0.349` (`0/5` wins).
   - `loc0_coh_t0.5` (neighbor-coherent selection): `0.909 / 0.513 / 0.250` (`+0.124` PR over random, but still `1/5` vs global PF).
   - `loc0_coh_t0.3`: `0.921 / 0.556 / 0.238` (`1/5` wins).
   - `loc0_coh_w6_t0.8` / `w12`: `0.895 / 0.481 / 0.261` and `0.887 / 0.454 / 0.272`.
3. **Pure monotone logistic observation likelihood (`blackout_fit_obs_smooth.ts`):**
   3-class OOF log loss `0.9175` vs 5-bin Laplace `0.8614` vs contaminated truncated-Gaussian mixture `0.8584` (`5/5` wins for mixture over logistic, `4/5` over 5-bin). Monotone logistic misses both the post-burnout residual-heat signature of `BURNT` cells (`~0.24-0.25` vs `UNBURNED ~0.12-0.17`) and the ~5% uniform outlier/dropout saturation.
4. **Per-particle `windBiasWalk` (`global_mix_t0.05_bw` and `loc0_best_bw`):**
   Did not beat baseline (`0.933 / 0.610 / 0.230`, `3/5` wins on global; `0.919 / 0.551 / 0.240`, `1/5` wins on local). Remains opt-in (`false`).
5. **High-tempering hybrid (`hyb_g005_l0.8`, `hyb_g005_l1.0`):**
   Over-weighted noisy single readings (`0.931 / 0.589 / 0.223`, `2/5` wins; `0.913 / 0.545 / 0.259`, `1/5` wins). The winning hybrid sits in the stable plateau `g = 0.05, l = 0.10..0.32`.

## 4. Phase D Recalibration Items Disabled (`reports/blackout/recalibration.md`)

- **`new_affected_3` recalibration:** `logit_shrunk` dropped pooled candidate-set log loss `0.1485 -> 0.1368` (`BSS 0.2749 -> 0.3328`), driven by late cutoffs (`t=66: 0.492 -> 0.419`), but slightly hurt early cutoffs (`t=18: 0.0369 -> 0.0376`, `t=30: 0.0768 -> 0.0780`), winning only **3/5** cutoffs. Kept raw.
- **`burning_now` recalibration:** `rawLL 0.1312 -> calLL 0.1312` (`3/5` wins). Kept raw.
- **`affected_now` recalibration:** won `5/5` cutoffs standalone (`0.1126 -> 0.1088`), **but enabling it hurt `new_affected_6` end-to-end** (`AUC 0.948 -> 0.937`, `PR 0.670 -> 0.618`, `LL 0.205 -> 0.207`, `BSS 0.420 -> 0.411`) because pushing `pAffectedNow` upward tightened the joint axiom `pNew6 <= 1 - pAffectedNow` and clipped `pNew6` near the fire front. Disabled (`applyToAffected: false`).
- **Isotonic PAV (`minBin = 60`):** lost PR-AUC (`0.670 -> 0.640` on `new_6`, `0.496 -> 0.456` on `new_3`) and underperformed `logit_shrunk` on log loss (`0.1951` vs `0.1931`). Rejected.

## 5. Phase E Wind Refinements & Thermal Age (`reports/blackout/wind_age_ablation.md`)

| Variant | Wind speed RMSE (6-step) | Dir RMSE (deg) | `new_6` AUC / PR / LL | BSS | Wins LL (/5) | Verdict |
|---|---:|---:|---|---:|---:|---|
| Baseline wind estimator | 0.920 m/s | 60.8 | 0.948 / 0.670 / 0.204 | 0.416 | - | BASE |
| `+ stationBiasCorrect` | **0.847 m/s** | 60.8 | 0.945 / 0.669 / 0.216 | 0.421 | 2/5 | REJECTED |
| `+ separateObsNoise` | 0.920 m/s | 60.8 | 0.946 / 0.659 / 0.210 | 0.407 | 0/5 | REJECTED |
| `+ regimeSwitching` | 0.920 m/s | 60.8 | 0.946 / 0.665 / 0.208 | 0.412 | 2/5 | REJECTED |
| `+ all three` | 0.847 m/s | 60.8 | 0.944 / 0.665 / 0.218 | 0.419 | 2/5 | REJECTED |

- **Thermal reading vs burning age (`E2`):** linear correlation across `n = 161` matched exact burning cells is `r = 0.0291` (`r^2 = 0.0008`). Means: `[0, 1.5): 0.7918`, `[1.5, 3.0): 0.7583`, `[3.0, 4.5): 0.7835`. Rejected; no age ramp added.
- **Disabling wind uncertainty (`windUncertainty: false`):** on `CAL01` (`N = 600`), `assim_no_wind_unc` achieved `n3 = 0.952 / 0.530 / 0.148` and `n6 = 0.952 / 0.697 / 0.204` vs `windUncertainty: true` (`0.949 / 0.496 / 0.148` and `0.948 / 0.670 / 0.205`). Because `CAL01` is only one scenario and `BLIND01`/`BLIND02` contain wind shifts, turning wind uncertainty off would risk overconfident blind forecasts; it remains **enabled**.
- **`quality_hint` weighting:** scored `0.932 / 0.598 / 0.229` (`BSS 0.357`), worse than both hybrid and legacy global PF. Confirmed not predictive.
- **Source-stratified latency:** even within a single source (`DRONE_A: 0.865 -> 0.926 -> 0.968`, `SAT_A: 0.895 -> 0.928 -> 0.943`), higher latency coincided with slightly higher AUC, likely confounded by cutoff-step mix. Not used as a weight without multi-scenario evidence.

## 6. Main Engine Ablations (Earlier Findings Preserved)

- **Ensemble forecasting (`mpc` vs `mpc_noens`):** no statistically significant difference in `wind_shift` or `dry_extreme` (50 seeds, both persistence and known-weather modes).
- **Firebreak min-cut planner (`mpc_fb`):** constructs 0 cells in the `default` scenario (identical output in 50/50 seeds) and shows no significant gain elsewhere. Remains opt-in (`useFirebreaks: false`).
- **Counterfactual dispatch (`cf`):** updated in Phase A (`R = 3`, local threat retargeting, anti-thrash hysteresis). Results improved dramatically vs the earlier `R = 6` version (active benchmark `default`: `1012 -> 108 ha`; `reduced_fleet`: `1763 -> 538 ha`; procedural `default`: `cf 101 ha` vs `front 260 ha`). It beats `front` across all 5 procedural scenarios and 3 of 5 benchmark scenarios, yet still trails `mpc` on all 5 scenarios in both worlds (`benchmark`: `108 vs 101`, `431 vs 171`, `538 vs 501`, `1585 vs 896`, `685 vs 560`). Full paired tests with Holm-Bonferroni `p_adj` are in `reports/RESULTS.md` and `reports/synthetic/RESULTS.md`.
- **Live-threat priority baselines (`greedy_prio`, `front_prio`):** replaced duplicate unburned-neighbour fallback with instantaneous `liveSpreadThreatPriority` (no ensemble). Small differences appear on `multi_ignition` (`1202 -> 1175 ha` and `1072 -> 1096 ha` on benchmark; `1200 -> 1208 ha` on procedural `reduced_fleet`), confirming local cell ranking contributes very little compared to global Hungarian/MPC dispatch.
