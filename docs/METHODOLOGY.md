# Methodology

## 1. Two-language architecture & world contract
- **Python (`python/`):** Offline data ingestion, cleaning with explicit boolean correction flags (`*_imputed`, `*_outlier`), grid alignment (area-weighted mean for continuous, mode for categorical), 10-minute shortest-arc weather interpolation, terrain/fuel/alignment features, spatial-block CV LightGBM + isotonic calibration + SHAP (`scripts/train_ignition.py`, verbatim PART 2 kit), and deterministic export (`fireline_data/export_world.py`).
- **TypeScript (`src/lib/fireline/`):** Loads `data/export/{world,weather}.json` via `worldLoader.ts` (falling back to procedural terrain if absent), recomputes `slope`, `aspect`, and `tan` identically in both paths, runs the stochastic CA, ensemble forecaster, dispatchers, statistical evaluation, and Next.js dashboard with **no database required** (`DATABASE_URL` optional).
- The JSON contract (`docs/WORLD_CONTRACT.md`) is the **only coupling** between Python and TypeScript and is validated in both languages.

## 2. Fire-spread model (hybrid physics CA)
Cell states: `0` unburned, `1` burning, `2` burnt out, `3` suppressed, `4` firebreak.
For every burning cell *n* and unburned Moore neighbour *c*:

`p(n→c) = clip(p_base · f_fuel(c) · f_moist(t) · f_wind(n→c, t) · f_slope(n→c) · rp(c), 0, 1)`

- `rp(c) = clamp((risk[c] / median(risk))^gamma, 0.5, 2.0)` is the optional hybrid risk prior (`gamma = 0` by default → bit-identical to pure physics, verified against golden burned-cell counts).
- Neighbours combine as `1 − Π(1 − p_i)`; dice come from counter-based `hashU(seed, t, cell)` (common random numbers).
- Burn duration = `max(1, round(burnMin + burnPerLoad · load))`. Optional downwind ember spotting (`dry_extreme`).

## 3. Predictive modelling & calibration
- Spatial-block cross-validation (`4 × 4` grid blocks, `GroupKFold`) prevents spatial leakage between nearby cells.
- Coordinates are excluded from features by default (`use_coords_as_features: false`).
- Class imbalance handled via `scale_pos_weight` followed by out-of-fold isotonic calibration; compared against a class-balanced logistic-regression baseline on the same holdout.
- Global SHAP summary (`TreeExplainer`), gain importance, precision-recall curve, and reliability diagram are exported to `reports/figures/`.

## 4. Calibration & held-out validation (`scripts/calibrate.ts`)
- Fits `(pBase, kWind, kSlope, moistExt, gamma)` to maximise mean Jaccard/IoU across 8 CRN seeds per fire using 200 seeded random-search samples followed by Nelder-Mead simplex refinement.
- Evaluates a 70/30 held-out fire split comparing **pure CA** (`gamma = 0`), **pure ML** (optimal risk threshold, no simulation), and **hybrid** (`gamma` fitted). When `data/export/history.json` is absent, runs a synthetic parameter-recovery test (`pBase`, `kWind`, `kSlope` within 25%) and explicitly reports that no real calibration was possible.

## 5. Coordination strategies & ablations
- **Baselines:** `none`, `random`, `greedy` (nearest burning cell), `front` (nearest burning cell with an unburned neighbour), `greedy_prio` and `front_prio` (pass instantaneous `liveSpreadThreatPriority` to units without ensemble forecasting), `risk` (static risk × value).
- **Optimised MPC (`mpc`):** Rolling-horizon (`R = 3`), `K = 48` ensemble over `H = 12`, threat-weighted Hungarian assignment with switching bonus and uncertainty reserve policy.
- **Counterfactual dispatch (`cf`):** Updated in Phase A (`R = 3`, `Kc = 8, Ke = 10, H = 8`), evaluating candidate interventions with common random numbers, local threat retargeting between replans, and anti-thrash hysteresis (`-3 * stepCost` within Chebyshev distance 2 of a valid current target).
- **Ablations:** `mpc_noens` (static risk stand-in), `mpc_fb` (Dinic min vertex-cut firebreak planner), `mpc_noreplan` (stale expired forecast), `mpc_noreplan_live` (plan-once with live threat refresh), plus `weatherForecast: "persistence" | "known"` comparison in `scripts/ablations.ts`.

## 6. Statistical evaluation
- Paired seeds (`101+`), 95% percentile-bootstrap CIs (2,000 resamples), two-sided paired Wilcoxon signed-rank tests with **Holm-Bonferroni** step-down multiplicity correction across headline tests (`burnedHa`, `containmentStep`).
- Multi-terrain robustness evaluated across procedural terrain seeds `[7, 11, 21, 42, 99]`.

## 7. PS1 The Blackout: Wind Shift pipeline (`bo-1` .. `bo-8`, updated `fix-A` .. `fix-G`)
- **Provenance & denominator:** Exported strictly as `source: "benchmark"` (**`ORGANISER BENCHMARK (synthetic)`**; official brief states "Synthetic benchmark only"). Primary forecast evaluation uses the **candidate set** (`burnable && !affected_now`, pooled `n = 12,520` cell-cutoffs across `[18, 30, 42, 54, 66]`); all-4,096 pooled metrics remain secondary.
- **Immutable cleaning & row-flip contract (`python/fireline_data/blackout/`):** Converts mixed units (`ft -> m`, `km/h -> m/s`, `pct -> [0, 1]`), removes exact duplicates, masks invalid/out-of-range weather fields (rejects wrapped directions rather than wrapping), drops corrupt thermal packets, imputes missing terrain fields with land-cover medians plus explicit boolean flags, and flips rows from north-up Cartesian data (`y = 0` south) to engine convention (`engine_row = 63 - data_row`).
- **Fitted logistic spread model (`scripts/fit_spread_model.py`, `spreadLogistic.ts`):** Trained on deduplicated `core_reference/historical_transitions.csv` (12,000 rows, 120 scenarios, 5-fold GroupKFold by `scenario_id`). Logistic regression (`CV ROC-AUC 0.8322`, `Brier 0.1164`, `LL 0.3709`) outperformed LightGBM (`0.8253`, `Brier 0.1181`) and matches generator reliability; extra features/interactions are rejected (`docs/NEGATIVE_RESULTS.md`).
- **Phase B state-initialised dynamics calibration (`scripts/blackout_calibrate_dynamics.ts`):** Starts from the true state at consecutive cutoffs (`18->30`, `30->42`, `42->54`, `54->66`) with cleaned full-scenario wind (historical calibration, not forecast). LOCO selected `speedScale = -0.15, burnDuration = 6` on `3/4` transitions (replacing the old filtered-from-ignition `-0.20`), cutting 6-step true-state `new_6` log loss from `0.1144` to `0.1127` (`4/5` cutoffs won).
- **Phase C cross-fitted smooth observation model (`scripts/blackout_fit_obs_smooth.ts`, `smoothObsModel.ts`):** Contaminated truncated-Gaussian density mixture `(1 - eps) * truncN(z; mu, sd) + eps * U(0,1)` over `{UNBURNED, BURNING, BURNT}` captures both post-burnout residual heat (`BURNT ~ 0.24-0.25`) and ~5% spike/dropout noise. Strictly out-of-fold (`LOCO`), it beat 5-bin Laplace on `4/5` cutoffs (`0.8614 -> 0.8584`) and monotone logistic on `5/5` (`0.9175 -> 0.8584`).
- **Phase C hybrid global + coherent local assimilation (`particleFilter.ts`):** Combines global particle log-weight selection (`hybridGlobalTemp = 0.05`) with zero-inflation (`rho = 0`), neighbor-coherent local marginal matching (`localTempering = 0.20`, `noReignite = true`, per-source weights `{GROUND_A: 1.5, DRONE_B: 1.0, SAT_A: 0.9, DRONE_A: 0.8}`). Zero prior inflation prevents 5% thermal spikes from spawning phantom fires; neighbor-count selection preserves front coherence (`+0.124` PR over random flipping). All packets remain strictly gated by `available_step <= cutoff`.
- **Phase D per-horizon gated recalibration (`scripts/blackout_recalibrate.ts`, `recalibrator.ts`):** Reads only stored `configs/blackout_recal.json` at inference (zero truth access). Applies `logit_shrunk` (`a = 0.5652, b = 0.8977`) to `new_affected_6` only (`4/5` LOCO wins; `n3`, `burning_now`, and `affected_now` remain raw as documented in `docs/NEGATIVE_RESULTS.md`) and strictly re-enforces `[0,1]`, non-burnable `= 0`, `pAffected >= pBurning`, `pNew6 + pAffected <= 1`, and `pNew6 >= pNew3`.
- **Simulated 6-unit containment (`scripts/blackout_dispatch.ts`):** Extends `units.ts` with `makeFleetFromOverrides` for heterogeneous `U1..U6` specs from `resources.csv` (rounding fractional cooldown steps upward with `Math.ceil`) and compares `none`, `front`, `mpc`, and `cf` under `spreadModel: "logistic"`.
