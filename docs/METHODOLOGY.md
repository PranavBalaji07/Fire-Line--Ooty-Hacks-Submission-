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
- **Baselines:** `none`, `random`, `greedy` (nearest burning cell), `front` (nearest burning cell with an unburned neighbour), `greedy_prio` and `front_prio` (fair local unburned-neighbour priority passed to units), `risk` (static risk × value).
- **Optimised MPC (`mpc`):** Rolling-horizon (`R = 3`), `K = 48` ensemble over `H = 12`, threat-weighted Hungarian assignment with switching bonus and uncertainty reserve policy.
- **Counterfactual dispatch (`cf`):** Evaluates candidate interventions using common random numbers (`Ke = 12, Kc = 10, H = 8`), modelling unit-capacity cluster suppression upon arrival. Sequential greedy allocation computes `MB = D0 − Da − lambdaCost · (travelSteps · stepCost + capacityCost)`, capturing diminishing returns and unit interaction, with optional width-3 beam search over the first 2 assignments.
- **Ablations:** `mpc_noens` (static risk stand-in), `mpc_fb` (Dinic min vertex-cut firebreak planner), `mpc_noreplan` (stale expired forecast), `mpc_noreplan_live` (plan-once with live threat refresh), plus `weatherForecast: "persistence" | "known"` comparison in `scripts/ablations.ts`.

## 6. Statistical evaluation
- Paired seeds (`101+`), 95% percentile-bootstrap CIs (2,000 resamples), two-sided paired Wilcoxon signed-rank tests with **Holm-Bonferroni** step-down multiplicity correction across headline tests (`burnedHa`, `containmentStep`).
- Multi-terrain robustness evaluated across procedural terrain seeds `[7, 11, 21, 42, 99]`.

## 7. PS1 The Blackout: Wind Shift pipeline (`bo-1` .. `bo-8`)
- **Immutable cleaning & row-flip contract (`python/fireline_data/blackout/`):** Converts mixed units (`ft -> m`, `km/h -> m/s`, `pct -> [0, 1]`), removes exact duplicates, masks invalid/out-of-range weather fields (rejects wrapped directions rather than wrapping), drops corrupt thermal packets, imputes missing terrain fields with land-cover medians plus explicit boolean flags, and flips rows from north-up Cartesian data (`y = 0` south) to engine convention (`engine_row = 63 - data_row`).
- **Fitted logistic spread model (`scripts/fit_spread_model.py`, `spreadLogistic.ts`):** Trained on deduplicated `core_reference/historical_transitions.csv` (12,000 rows, 120 scenarios, 5-fold GroupKFold by `scenario_id`). Logistic regression (`CV ROC-AUC 0.8322`, `Brier 0.1164`) outperformed LightGBM (`0.8253`, `Brier 0.1181`) and is integrated behind `spreadModel: "logistic"` while keeping `spreadModel: "analytic"` bit-identical.
- **Robust causal wind estimator (`windEstimator.ts`):** Per-step median speed, circular mean bearing, damped short-term trend, and random-walk future uncertainty (`windStepStdDeg`, `windStepStdSpeed` estimated from cleaned `CAL01` packets). Strictly gates `available_step <= cutoff`.
- **Calibration (`scripts/blackout_calibrate.ts`):** Fits `burnDuration` and `speedScale` (additive logit offset) plus `windUncertaintyScale` on `CAL01` with leave-one-cutoff-out cross-validation (LOCO-CV) and in-sample scores reported separately (`configs/blackout_calibrated.json`).
- **Observation model (`scripts/blackout_fit_obs.ts`, `observationModel.ts`):** Binned Laplace-smoothed log-likelihood ratios per sensor source (`DRONE_A`, `DRONE_B`, `SAT_A`, `GROUND_A`) learned strictly from `CAL01` exact matches (`event_step == cutoff_step`) and stored in `configs/blackout_obs_model.json` so inference never reads ground truth. `quality_hint` is empirically flat/uninformative (`MAE 0.181-0.256`) and used only as ablation #6.
- **Bootstrap particle filter (`particleFilter.ts`):** `N = 300` seeded particles replay steps `0..cutoff` with logistic spread and wind uncertainty, evaluate each packet against particle state at `packet.event_step` (stale-info rule) strictly for `available_step <= cutoff`, apply tempered log-likelihood updates (`obsTempering = 0.05` avoiding collapse), systematically resample with distinct future seeds when `ESS < N/2`, guard collapse with a physics-only fallback, and forecast `new_affected_3` (+30 min) and `new_affected_6` (+60 min).
- **Simulated 6-unit containment (`scripts/blackout_dispatch.ts`):** Extends `units.ts` with `makeFleetFromOverrides` for heterogeneous `U1..U6` specs from `resources.csv` (rounding fractional cooldown steps upward with `Math.ceil`) and compares `none`, `front`, `mpc`, and `cf` under `spreadModel: "logistic"`.
