# Methodology

## 1. Data and preprocessing
No provided data ⇒ no ingestion/cleaning pipeline was built (see `DATA_AUDIT.md`). The synthetic layers are validated by explicit range/NaN/consistency checks. Weather is generated analytically per step (so no interpolation or imputation is performed, and nothing is silently altered).

## 2. Fire-spread model (cellular automaton)
State per cell: 0 unburned, 1 burning, 2 burnt out, 3 suppressed, 4 firebreak; plus burn timer and ignition step.

For every burning cell *n* and every unburned Moore neighbour *c* (diagonals at √2 × 100 m):

`p(n→c) = clip( p_base · f_fuel(c) · f_moist(t) · f_wind(n→c, t) · f_slope(n→c) , 0, 1 )`

* `f_fuel(c)` = fuel-type flammability × per-cell density noise (0 for non-burnable).
* `f_moist(t) = max(0, 1 − m(t)/m_ext)`; `m = clip(0.04 + 0.22·RH/100 − 0.0015·(T−20), 0.03, 0.35)`.
* `f_wind = exp(k_w · v · cos θ)`; θ = angle between the spread bearing and the direction the wind blows toward.
* `f_slope = exp(k_s · clamp(tan φ, ±0.8))`, φ = slope along n→c (uphill faster).
* Neighbours combine as `P(ignite c) = 1 − Π(1 − p_i)`; the cell ignites if `hash(seed, t, c) < P`.
* Burn duration `= round(2 + 5·load)` steps, then the cell is burnt out.
* Spotting (only `dry_extreme`): each burning cell launches an ember with probability `0.01·v/10`, landing 3–7 cells downwind (±20°), igniting with probability 0.35.

Tests prove: bit-identical reruns per seed; E ≫ W extent under east wind; N ≫ S extent on a slope rising to the north; firebreak/suppressed cells never ignite; timers advance.

## 3. Ensemble forecast
From the current state, K clones (different seeds) advance H steps with the latest weather held constant. `burn_prob(c)` = fraction of members in which an unburned cell ignites; `arrival(c)` = mean steps to ignition among those; `uncertainty` = coefficient of variation of the number of newly burned cells.

## 4. Units
Per step: cooldown ⇒ wait; else act if possible (suppress up to `capacity` burning cells in `reach`, ranked by the strategy's threat map; or build firebreak cells); else move along an A* path with a movement budget (speed, carry-over capped at 2×). Everything is in `units.ts::stepUnits`.

## 5. Strategies
* **None** – control. **RandomStatic** – each unit sent once to a random burnable cell. **NearestFireGreedy** – each free unit takes the nearest unclaimed burning cell (a deliberately competent baseline: it de-duplicates targets). **RiskPrioritised** – free units pick the front cell with the highest static risk × value exposure (ignores distance and timing).
* **OptimisedMPC** – see below. Ablations: `mpc_noens` (static risk instead of ensemble burn_prob/arrival), `mpc_noreplan` (forecast and Hungarian once, then only local retargeting), `mpc_fb` (adds firebreak tasks).

### MPC details
1. Forecast (K=48, H=12). 2. Threat of burning front cell *i*: `Σ_c p(i→c) · burn_prob(c) · (1 + 2·value(c)/10) · (1 + load(c)) / (1 + arrival(c)/6)`. 3. Candidates = top-threat front cells, ≥2 cells apart. 4. Cost `C[i,j] = travel_steps(i,j) − λ·threat(j)/max_threat − switch_bonus·[j ≈ current target]`; Hungarian (rectangular), no target used twice. 5. Reserve: if CV > 0.8, the `floor(0.2·n)` worst-cost units are held back. 6. Reason string records the threatened cell, its burn_prob, arrival, downwind/uphill/settlement tags, ETA and rank.

### Firebreak planner
Region = unburned burnable cells with burn_prob ≥ 0.05. Node-split graph (cell cost 1, settlement cells 1000), source = region cells adjacent to fire, sink = settlement cells with burn_prob ≥ 0.03, infinite 8-neighbour edges; max-flow (Dinic) ⇒ minimum vertex cut. If the cut exceeds 30 cells it is rejected. A test verifies the cut separates front from settlement in a corridor.

## 6. Evaluation protocol
Scenarios: default, wind_shift, reduced_fleet, dry_extreme, multi_ignition. For each seed *s* (101…): same jittered ignition, same weather, same per-cell dice for every strategy. Metrics per run: burned cells/ha, peak front, containment step (+contained flag), units deployed, actions, cells treated, travel km, value lost, firebreak cells. Statistics: mean, SD, 95 % percentile bootstrap CI (2000 resamples), paired differences with bootstrap CI, percent improvement relative to the reference mean, win rate, two-sided Wilcoxon signed-rank p. Persisted in PostgreSQL (`eval_batches`, `eval_runs`) and exported to `reports/`.

## 7. Not implemented from the brief (and why)
Real-data ingestion/features/LightGBM + isotonic calibration + SHAP + spatial CV, Optuna calibration of physics constants, supplementary datasets S1–S7, transfer learning, ConvLSTM, robustness heat-map: all require data that was not provided or were Tier C. The design in the brief for them still applies once data exists (the `risk` layer is the intended `risk_prior` hook).
