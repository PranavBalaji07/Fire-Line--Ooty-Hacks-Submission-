# 5-minute demo script

1. **Data honesty & quality (30 s)** – tab *Data, method & limits*: state up front that no datasets were supplied, the world is synthetic; show the layer sanity table and checks.
2. **Prediction / explainability (45 s)** – tab *Simulation*: toggle *risk index* and *fuel*; click a cell: the factor bars show fuel, moisture, wind and slope contributions to its ignition probability (physics attribution, not SHAP).
3. **Simulation (60 s)** – scenario *Default*, press **Run both strategies**. Play; point out faster spread downwind (east) and uphill, wind arrows, enable *forecast burn-prob* layer on panel B (ensemble map refreshed every 3 steps).
4. **Coordination (60 s)** – compare A (nearest-fire greedy) and B (Optimised MPC) on identical seed, ignition and weather. Click a unit marker or a log line: read the dispatch reason (threatened cell, burn_prob, arrival time, ETA).
5. **Adaptability (45 s)** – scenario *Wind shift* or, mid-playback, set wind 10 m/s toward S and press **Shift wind now**; both replays continue from the current step with the new wind. Note MPC re-targets.
6. **What-if (20 s)** – add 2 engines, run, read Δ burned ha and containment time (single seed: illustrative).
7. **Numbers (60 s)** – tab *Results & statistics*: headline table (MPC vs greedy, paired Δ, 95 % bootstrap CI, Wilcoxon p, win rate), per-scenario tables and CI bars, ablation table (plan-once is much worse; ensemble/firebreak effects small) and the limits slide.
