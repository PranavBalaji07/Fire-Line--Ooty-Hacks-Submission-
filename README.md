# FIRELINE - wildfire simulation & containment intelligence (Ooty Hacks 2026, Mission 01)

> **DATA SOURCE STATUS: `benchmark` (`ORGANISER BENCHMARK (synthetic)` - official brief states "Synthetic benchmark only")** - `data/raw/blackout/` is integrated end-to-end (`bo-1` .. `bo-8`, accuracy overhaul `fix-A` .. `fix-G`). The dashboard displays **`ORGANISER BENCHMARK (synthetic)`** on every page (`REAL DATA` is strictly reserved for real field observations). Synthetic procedural results live separately in `reports/synthetic/`.

A fully offline wildfire simulation, predictive-modelling, multi-agent coordination, and statistical evaluation platform on a **64×64 grid (100 m cells, 10-minute steps)** with **no database required** (`DATABASE_URL` is optional).

## Architecture

```mermaid
flowchart LR
  subgraph PY["Python pipeline (python/)"]
    RAW["data/raw/ (pending)"] -.-> ING["ingest → clean → grid → features"]
    SYN["make_synthetic_data.py"] --> TR["train_ignition.py<br/>LightGBM + spatial CV<br/>isotonic cal + SHAP"]
    ING -.-> TR
    TR --> EXP["export_world.py<br/>(byte-deterministic)"]
  end
  EXP --> WC["data/export/{world,weather}.json<br/>(Schema v1 Contract)"]
  subgraph TS["TypeScript engine & UI (src/)"]
    WC --> WL["worldLoader.ts"]
    WL --> SIM["CA Simulator (sim.ts)<br/>hybrid riskPrior gamma<br/>counter-based RNG"]
    SIM --> FC["Ensemble forecaster<br/>persistence | known wx"]
    FC --> DISP["Dispatchers<br/>greedy / front / MPC<br/>Counterfactual CRN (cf)"]
    DISP -->|"applyActions()"| SIM
    SIM --> EVAL["evaluate.ts + calibrate.ts<br/>multi-terrain + Holm-Bonferroni"]
    EVAL --> REP["reports/{RESULTS.md,summary.json,<br/>validation.md,ablations.md}"]
    EVAL -. optional .-> DB[(PostgreSQL)]
    REP --> UI["Next.js Dashboard<br/>(offline file-backed)"]
    SIM --> UI
  end
```

The JSON contract (`docs/WORLD_CONTRACT.md`) is the **only coupling** between Python and TypeScript and is validated in both languages.

## Run commands (offline, no database required)

```bash
# Python pipeline (Phase A dry run)
python -m venv python/.venv
# Windows: python/.venv/Scripts/pip install -r python/requirements.txt
# POSIX:   python/.venv/bin/pip install -r python/requirements.txt
make py-synth py-train py-export py-test py-lint

# TypeScript engine, calibration, evaluation & dashboard
npm install
npm run selftest                      # 26 checks (golden gamma=0, contract, Holm, cf, CRN)
npm run calibrate                     # synthetic recovery test (or real fit if history.json exists)
npx tsx scripts/ablations.ts 50       # ensemble (persistence vs known) + firebreak trigger diagnosis
npm run evaluate -- 20                # 13 strategies x 5 scenarios + multi-terrain [7,11,21,42,99]
npm run build && npm start            # dashboard at http://localhost:3000

# PS1 The Blackout: Wind Shift pipeline (offline, requires data/raw/blackout/)
# Windows: python/.venv/Scripts/python.exe python/scripts/blackout_data.py --config python/configs/blackout.yaml
# Windows: python/.venv/Scripts/python.exe python/scripts/fit_spread_model.py
make blackout-all                     # POSIX/make: clean, fit, orient, calibrate, obs, eval, diagnostics, predict, dispatch, test
npm run blackout:orient               # north-up vs flipped orientation regression check
npm run blackout:calibrate:dynamics   # Phase B state-initialised 12-step LOCO dynamics calibration
npm run blackout:obs:smooth           # Phase C3 cross-fitted contaminated-Gaussian obs likelihoods
npm run blackout:assim                # Phase C local/hybrid assimilation ablation
npm run blackout:recalibrate          # Phase D per-horizon LOCO recalibration & thresholds
npm run blackout:evaluate -- --particles=1200 # candidate-set primary evaluation + secondary all-4,096
npm run blackout:diagnostics          # true-state ceiling & error-source decomposition
npm run blackout:predict -- --particles=1200  # blind/CAL01 CSVs in submission/ (zero truth imports)
npm run blackout:dispatch             # simulated 6-unit U1..U6 containment dispatch on CAL01
npm run blackout:test                 # leakage, determinism, row-flip, recalibrator, fixture, provenance checks
```

## PS1 The Blackout: Wind Shift verified results (`CAL01`, `ORGANISER BENCHMARK (synthetic)`)

Primary forecast denominator: **candidate set** (`burnable && !affected_now`, pooled `n = 12,520` cell-cutoffs across `[18, 30, 42, 54, 66]`). All `CAL01` numbers are single-scenario (`obs` model cross-fitted via LOCO folds; see `docs/NEGATIVE_RESULTS.md` for rejected experiments).

- **Fitted logistic spread model (`reports/blackout/spread_model_report.json`):** 12,000 deduplicated transitions across 120 scenarios, 5-fold GroupKFold by `scenario_id`: logistic `ROC-AUC 0.8322` (`Brier 0.1164`, `LL 0.3709`) vs LightGBM `0.8253` (`Brier 0.1181`, `LL 0.3769`).
- **Orientation check (`blackout:orient`):** north-up (`engine_row = 63 - data_row`) beats flipped on `CAL01` `affected_now` (`0.9777` vs `0.9479` pooled ROC-AUC).
- **Phase B dynamics (`reports/blackout/dynamics_calibration.md`):** state-initialised 12-step LOCO selected `speedScale = -0.15, burnDuration = 6` (`3/4` folds), improving 6-step true-state `new_6` LL `0.1144 -> 0.1127` (`4/5` cutoffs won).
- **Candidate-set `CAL01` progression (`reports/blackout/evaluation.md`, `N = 1200`):**
  - Persistence (no physics): `n3 0.500/0.072/0.990 (BSS -0.077)` | `n6 0.500/0.135/1.868 (BSS -0.156)` | all-4,096 mean AUC `0.5736`
  - Thermal-only smoothing: `n3 0.668/0.160/0.253 (BSS 0.013)` | `n6 0.695/0.292/0.385 (BSS 0.022)` | all-4,096 mean AUC `0.7162`
  - Physics-only (`s=-0.15`): `n3 0.896/0.309/0.181 (BSS 0.152)` | `n6 0.896/0.462/0.261 (BSS 0.251)` | all-4,096 mean AUC `0.9321`
  - Legacy global PF (`s=-0.20`, 5-bin, `N=300` prior): `n3 0.935/0.473/0.166 (BSS 0.243)` | `n6 0.936/0.641/0.233 (BSS 0.379)` | `E[n6] 1143/1693` | all-4,096 mean AUC `0.9476`
  - Matched legacy global PF (`s=-0.20`, `N=1200`): `n3 0.943/0.465/0.155 (BSS 0.253)` | `n6 0.943/0.644/0.214 (BSS 0.399)` | all-4,096 mean AUC `0.9547`
  - Phase B+C hybrid (`g=0.05, l=0.20`, LOCO smooth mix, coherent `noReignite`, `N=1200`): `n3 0.949/0.498/0.148 (BSS 0.277)` | `n6 0.948/0.670/0.205 (BSS 0.420)` | all-4,096 mean AUC `0.9586`
  - **Phase B+C+D submitted (`+ n6 logit_shrunk`, `N=1200`)**: **`n3 0.949/0.498/0.148 (BSS 0.277)`** | **`n6 0.943/0.646/0.198 (BSS 0.440)`** | **`E[n6] 1631/1693 (-3.7%)`** | all-4,096 mean AUC **`0.9583`** (0 fallbacks across all 15 cutoffs, ESS 847-1033)
  - True-state ceiling (`s=-0.15`, oracle wind): `n3 0.983/0.815/0.085` | `n6 0.984/0.899/0.113` | `E[n6] 1601/1693`
- **Simulated 6-unit dispatch (`reports/blackout/dispatch.json`, `U1..U6`, `s=-0.15`, 10 seeds, 72 steps):**
  - 60-min delay (`t=6`): `none 3329.7 ha` vs `front 1638.2 ha` (-50.8%, 3/10 contained) vs **`mpc 1453.2 ha` (-56.4%, 2/10 contained)** vs `cf 1682.7 ha` (-49.5%, 3/10 contained; down from old `2283.1 ha`)
  - 180-min delay (`t=18`): `none 3329.7 ha` vs `front 2955.1 ha` (-11.3%) vs **`mpc 2825.8 ha` (-15.1%)** vs `cf 2867.0 ha` (-13.9%), all 0/10 contained
- **Leakage, invariance & schema tests (`blackout:test`):** checks row-flip bijection, static zero-truth import in `blackout_predict.ts` and `recalibrator.ts`, no-leakage for both global and hybrid local assimilation, determinism, candidate-set fixture, recalibrator joint probability axioms, diagnostics ceiling tolerance, provenance alignment, and 61,440-row submission CSV schema.

## Key verified findings - active benchmark world (`source: benchmark`, `risk: heuristic`, 20 seeds)

- **5-scenario paired evaluation** (`reports/RESULTS.md`, Holm-Bonferroni `p_adj`, fixed `cf` `R=3` + live-threat `greedy_prio`/`front_prio`):
  - `default`: `none 2178` · `greedy 108` · `front 107` · `mpc 101` (`5%` vs `front`, `p_adj=1.000`) · **`cf 108`** (down from `1012 ha`)
  - `wind_shift`: `none 1307` · `greedy 415` · `front 390` · `mpc 171` (`56%` vs `front`, `p_adj=0.075`) · **`cf 431`** (down from `955 ha`)
  - `reduced_fleet`: `none 2178` · `greedy 1301` · `front 1208` · `mpc 501` (**`59%` vs `front`, `p_adj=0.036`**) · **`cf 538`** (down from `1763 ha`)
  - `dry_extreme`: `none 2833` · `greedy 1899` · `front 1781` · `mpc 896` (`50%` vs `front`, `p_adj=0.066`) · **`cf 1585`** (down from `2518 ha`)
  - `multi_ignition`: `none 2814` · `greedy 1202` (`greedy_prio 1175`) · `front 1072` (`front_prio 1096`) · `mpc 560` (`48%` vs `front`, `p_adj=0.062`) · **`cf 685`**
- **Procedural synthetic baseline (`reports/synthetic/RESULTS.md`, `source: synthetic`, 20 seeds):** `default` `front 260` / `cf 101` / `mpc 77`; `wind_shift` `front 213` / `cf 131` / `mpc 94`; `reduced_fleet` `front 1114` / `cf 670` / `mpc 281`; `dry_extreme` `front 1968` / `cf 1887` / `mpc 1709`; `multi_ignition` `front 1424` / `cf 1097` / `mpc 770`. Fixed `cf` beats `front` on all 5 procedural scenarios yet still trails `mpc`.
- **Real-world ignition-location robustness (`reports/blackout/ignition_robustness.json`, 5 sites x 5 seeds):** `front 84 ha` vs `mpc 79 ha` (`-6%`, `p_adj=0.455`, not significant with 6 corner/edge bases and no settlements).
- **Ensemble & firebreak ablations (`reports/ablations.md`, 20 seeds):**
  - Ensemble forecast shows **no significant gain** over static risk scoring in `wind_shift` (persistence: `170.9 vs 207.3 ha`, `p=0.492`; known weather: `142.2 vs 207.3 ha`, `p=0.185`) or `dry_extreme` (`895.8 vs 996.7 ha`, `p=0.717`).
  - Firebreak min-cut planner built `>0` cells in **0/20** `default` runs (procedural terrain 7); settlements stayed below `burnProb < 0.03` in **85/85 checks** for `default`, `wind_shift`, and `reduced_fleet`. Kept behind `useFirebreaks: false`.
- **Multi-terrain robustness** (`[7, 11, 21, 42, 99]`, 5 seeds/terrain, procedural worlds, pooled MPC vs `front`): see `reports/RESULTS.md`.
- **Calibration (`reports/validation.md`):** synthetic recovery passed (`pBase` 21.5%, `kWind` 0.4%, `kSlope` 2.1% error vs 25% threshold). Real-footprint calibration awaits `data/export/history.json`.
- **Data quality & Phase A dry-run (`reports/data_quality.json`):** top-level report now serves all 6 real PS1 Blackout datasets. PS1 has no cell-level daily ignition labels (`risk_source: heuristic` defined in `python/configs/blackout.yaml`); the Phase A LightGBM dry-run (`reports/ignition_metrics.json`, `source: synthetic`) is kept clearly labelled synthetic and never presented as real PS1 accuracy.

## Deployment (GitHub Pages + optional public Node host)

- **GitHub Pages (static client-side Fireline app):** `.github/workflows/pages.yml` builds `scripts/build_android_web.ts` (~1.35 MB, zero backend server) and deploys to `https://pranavbalaji07.github.io/Fire-Line--Ooty-Hacks-Submission-/`. Enable once in **Settings -> Pages -> Source: GitHub Actions**.
- **Full Next.js Ember Atlas UI (`/api/*`):** See [`docs/DEPLOY.md`](docs/DEPLOY.md) for hardened hosting configs (`Dockerfile`, `render.yaml`, `fly.toml`, optional `vercel.json`) and local demo tunnels (`scripts/share-demo.sh` / `scripts/share-demo.ps1`). The offline workflow above remains unchanged.

- **Serverless note (Vercel):** On serverless deployments, each function instance keeps its own in-memory rate limiter, concurrency gate, and simulate LRU cache — limits and cache hits are **not shared** across instances. Use a single-container host (Render or Fly.io) if you want shared per-instance limits and cache warmth.

## Documentation

`docs/WORLD_CONTRACT.md` · `docs/METHODOLOGY.md` · `docs/ASSUMPTIONS.md` · `docs/LIMITATIONS.md` · `docs/DATA_AUDIT.md` · `docs/DATA_QUALITY.md` · `docs/UI_GUIDE.md` · `docs/DEMO_SCRIPT.md` · `docs/DEPLOY.md` · `reports/RESULTS.md` · `reports/validation.md` · `reports/ablations.md`
