# 🔥 FIRELINE — wildfire simulation & containment intelligence (Ooty Hacks 2026, Mission 01)

A fully offline platform that simulates wildfire spread on a 64×64 grid (100 m cells, 10-minute steps), forecasts it with a stochastic ensemble, coordinates a limited fleet of firefighting units, and **proves with paired statistics** whether the optimised strategy beats baselines.

> **Read this first — scope and honesty notes**
> * **No datasets were provided** (`data/raw/` was empty), so the world (terrain, fuel, value-at-risk, weather) is **procedurally generated and seeded**. Nothing here is validated against a real fire. See `docs/DATA_AUDIT.md`.
> * Consequently there is **no ML ignition model, no SHAP and no real-fire calibration** in this build. The "risk index" is a documented heuristic; the cell explanation is an exact factor breakdown of the physics rule. The Python training kit from the brief was **not** run or shipped (no data to train on, and this sandbox runs a Node/Next.js stack).
> * The implementation is TypeScript (Next.js + PostgreSQL via Drizzle) instead of the Python/Streamlit stack in the brief, because that is what this runtime builds and serves. The architecture (tiers, module boundaries, MPC loop) follows the brief.

## What is implemented

| Tier | Module (`src/lib/fireline/`) | Notes |
|---|---|---|
| Data | `world.ts`, `config.ts` | seeded terrain/fuel/value layers, sanity checks, single angle convention |
| Simulation | `sim.ts`, `weather.ts` | probabilistic Moore-neighbourhood CA, wind/slope/moisture/fuel factors, optional spotting, `applyActions()` as the only mutation entry point, counter-based RNG |
| Forecast | `forecast.ts` | K-member stochastic ensemble ⇒ burn-probability + expected arrival-time maps, uncertainty (CV) |
| Agents | `units.ts`, `pathfinding.ts` | two unit types, A*, speed budget, reach, capacity, cooldown, state machine |
| Decision | `strategies.ts`, `hungarian.ts`, `firebreak.ts` | None / RandomStatic / NearestFireGreedy / RiskPrioritised / **OptimisedMPC** (rolling horizon, Hungarian, switching bonus, reserve policy, dispatch reasons) + firebreak min-cut (Dinic) + ablations |
| Evaluation | `evaluate.ts`, `stats.ts`, `scripts/evaluate.ts` | same seeds for every strategy, bootstrap CIs, paired Wilcoxon, ablations, results in PostgreSQL + `reports/` |
| UI | `src/components/*` | side-by-side canvas replay, layers, live wind shift, ignition picker, dispatch reasons, cell explanation, what-if, results & method tabs |

## Run it

```bash
npm install
npx drizzle-kit push                # create tables (PostgreSQL, DATABASE_URL in .env)
npx tsx scripts/selftest.ts         # 19 tests: determinism, asymmetry, unit constraints, optimiser, stats
npx tsx scripts/evaluate.ts 50      # full evaluation (~2.5 min) -> DB + reports/RESULTS.md, results.csv, summary.json
npm run build && npm start          # dashboard at http://localhost:3000 (no network needed)
```

Runtimes (this sandbox): 200 CA steps ≈ 3 ms; a 48-member × 12-step forecast ≈ 15 ms; one 144-step MPC episode ≈ 50–700 ms; full evaluation (5 scenarios × 8 strategies × 50 seeds = 2000 episodes) ≈ 2.5 min.

## Architecture

```mermaid
flowchart LR
  W[World layers<br/>elevation, fuel, value] --> S[CA Simulator<br/>wind·slope·moisture·fuel]
  WX[Weather driver<br/>+ shifts] --> S
  S -->|state snapshot| F[Ensemble forecaster<br/>K runs → burn_prob, arrival]
  F --> T[Threat scoring]
  T --> H[Hungarian dispatch<br/>+ switching bonus + reserve]
  FB[Firebreak min-cut] --> H
  H -->|targets + reasons| U[Units engine<br/>A*, speed, capacity, cooldown]
  U -->|applyActions| S
  S --> E[Evaluation harness<br/>paired seeds, CIs, Wilcoxon]
  E --> DB[(PostgreSQL)]
  S --> UI[Dashboard]
  DB --> UI
```

Feedback loop: every R=3 steps the MPC re-queries the forecaster with the current fire state and latest observed weather (persistence forecast) and re-solves the assignment.

## Conventions
Arrays are flat `[y*64+x]`, y = row from the north edge. Angles are degrees clockwise from north; **wind direction = direction the wind blows toward**. Tested in `scripts/selftest.ts`.

## Documentation
`docs/DATA_AUDIT.md`, `docs/METHODOLOGY.md`, `docs/ASSUMPTIONS.md`, `docs/LIMITATIONS.md`, `docs/DEMO_SCRIPT.md`, generated `reports/RESULTS.md`.

## Headline results (50 paired seeds per scenario, burned hectares, see `reports/RESULTS.md`)
Optimised MPC vs nearest-fire greedy: default −67 %, wind_shift −59 %, reduced_fleet −67 %, dry_extreme −19 %, multi_ignition −56 % (all paired Wilcoxon p < 0.001). Ablations: removing MPC replanning is far worse (p < 0.001 everywhere); removing the ensemble or adding firebreaks makes no significant difference in any scenario.
