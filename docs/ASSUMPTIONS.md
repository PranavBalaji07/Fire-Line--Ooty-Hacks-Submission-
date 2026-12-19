# Assumptions and defaults

| # | Assumption | Reason |
|---|---|---|
| 1 | **Stack changed to TypeScript / Next.js / PostgreSQL** instead of Python / Streamlit. | The runtime that builds and serves this project is Next.js; the brief says the data/runtime facts win. Module boundaries of the brief are kept. |
| 2 | **Synthetic world**, no real data. | `data/raw/` empty; brief forbids inventing data presented as real. All reports state this. |
| 3 | No ML risk model, SHAP, calibration, or Optuna fitting. | Nothing to train on or to fit against. Physics constants (`p_base=0.13`, `k_w=0.09`, `k_s=2.2`, `m_ext=0.35`) are hand-set; `p_base` was adjusted on seeds 1–10 so the no-intervention fire burns roughly 30–70 % of the map in 24 h and fleets are neither trivially winning nor hopeless. |
| 4 | `risk_prior` = 1 in the simulator. | The heuristic risk index would double-count flammability. It is used only by the RiskPrioritised baseline and by the "MPC without ensemble" ablation. |
| 5 | Domain-wide weather (one wind vector per step). | No spatial wind data; the CA precomputes 8 wind factors per step. Shifts ramp linearly over 3 steps along the shortest arc. |
| 6 | Forecast = persistence of the latest observed weather; future unit actions are not simulated in the ensemble. | Standard simple MPC forecast; makes the wind-shift scenario a genuine test of replanning. |
| 7 | Detection + mobilisation delay of 12 steps (2 h) before any unit can act (all strategies). | Without it, units reach a 1-cell fire and every strategy contains it. |
| 8 | Unit speeds are effective off-road movement budgets (engine 5, crew 2.5 cells/step), not road speeds. | No road network. Terrain slope penalises uphill moves in A*. |
| 9 | Suppression: a burning cell → state 3 (cannot burn again). Firebreak: unburned cell → state 4. Both counted per action up to capacity, within reach, then cooldown. | Documented choice among the brief's two options. |
| 10 | Units cannot be burned over and may stand in cells that ignite. | Keeps the unit model simple; safety is outside scope. |
| 11 | **Containment** = first step at which no cell is burning. Runs that still burn at step 144 (24 h) are censored at 144 and counted as not contained. | Precise, reproducible definition. Unsuppressed fires also eventually burn out, so containment time is meaningful only together with burned area. |
| 12 | **Burned area** = number of cells ever ignited (incl. later suppressed) × 1 ha. **Value lost** = Σ value of those cells. | |
| 13 | Evaluation seeds 101…(100+N); tuning used 1–10. | Avoids evaluating on tuning seeds. |
| 14 | Randomness: counter-based hash of (seed, step, cell) rather than a sequential generator. | Common random numbers ⇒ strategies face the same dice per cell; reproducibility independent of call order. |
| 15 | Ensemble member seeds are derived from (run seed, step, member) with a different salt, so the forecaster never "knows" the true future dice. | No oracle leakage. |
| 16 | Wilcoxon uses a normal approximation with tie and continuity corrections; **Holm-Bonferroni** step-down adjustment (`p_adj`) is applied across headline tests (`burnedHa`, `containmentStep`) per scenario. | Controls family-wise error rate across multiple comparisons. |
| 17 | MPC defaults: K=48, H=12, R=3, λ=8, switch bonus 3 steps, reserve 20 % when ensemble CV > 0.8, value weight 2. | Chosen on seeds 1–10 with coarse probing (not a systematic sweep). |
| 18 | **Two-language offline architecture:** Python (`python/`) handles ingestion/cleaning/features/LightGBM+calibration+SHAP and exports deterministic JSON (`docs/WORLD_CONTRACT.md`); TypeScript runs simulation, dispatch, evaluation, and dashboard with optional PostgreSQL (`DATABASE_URL` not required). | Keeps existing tested TS engine while adding a reproducible ML pipeline. |
| 19 | **Deterministic base & settlement placement** (for synthetic export): bases at `[50, 8]` and `[14, 8]` (nudged to nearest burnable cell if non-burnable), settlements at `[30, 53, 3]`, `[50, 40, 2]`, `[12, 46, 2]`. | Provides comparable scenario geometry before real asset/station layers arrive. |
| 20 | **Hybrid risk prior `gamma = 0` by default**; when fitted, `rp[c] = clamp((risk[c]/median(risk))^gamma, 0.5, 2.0)`. | Preserves bit-identical baseline physics when uncalibrated (`configs/calibrated.json` is written only when real footprints exist in `data/export/history.json`). |
| 21 | **Counterfactual dispatch (`cf`) settings:** `Kc=8, Ke=10, H=8, R=6, lambdaCost=0.25, stepCost=0.8, capacityCost=0.3, minMB=0` (when `burning > 60`, deterministic guard uses `Kc=6, Ke=6, H=6`). Models unit-capacity cluster suppression upon arrival with arrival-bucket caching and exact `D0` reuse. | Keeps `default` well under the 5 s/episode budget and full multi-scenario evaluation practical while staying deterministic. |
| 22 | **Multi-terrain seeds:** `[7, 11, 21, 42, 99]` on procedural terrains. | Evaluates generalisation beyond a single terrain seed (`7`). |
