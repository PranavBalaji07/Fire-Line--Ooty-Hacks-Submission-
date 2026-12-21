#  FIRELINE — wildfire simulation & containment intelligence (Ooty Hacks 2026, Mission 01)

> **DATA SOURCE STATUS: `real` (PS1 The Blackout: Wind Shift organiser benchmark — official brief states "Synthetic benchmark only")** — `data/raw/blackout/` is integrated end-to-end (`bo-1` .. `bo-8`). The dashboard displays a **REAL DATA** badge on every page with the PS 01 benchmark disclosure. Earlier synthetic-pipeline results below are preserved for reproducibility and explicitly labelled synthetic.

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
make blackout-all                     # POSIX/make: clean, fit, orient, calibrate, obs, eval, predict, dispatch, test
npm run blackout:orient               # north-up vs flipped orientation regression check
npm run blackout:calibrate            # LOCO-CV global physics calibration on CAL01
npm run blackout:obs                  # exact-match per-source observation likelihoods (CAL01)
npm run blackout:evaluate             # 6-method CAL01 evaluation + tempering sweep
npm run blackout:predict              # blind/CAL01 CSVs in submission/ (zero truth imports)
npm run blackout:dispatch             # simulated 6-unit U1..U6 containment dispatch on CAL01
npm run blackout:test                 # leakage, determinism, row-flip, sanity, CSV schema checks
```

## PS1 The Blackout: Wind Shift verified results (`CAL01` — brief notes "Synthetic benchmark only")

- **Fitted logistic spread model (`reports/blackout/spread_model_report.json`):** 12,000 deduplicated transitions across 120 scenarios, 5-fold GroupKFold by `scenario_id`: logistic `ROC-AUC 0.8322` (`Brier 0.1164`) vs LightGBM `0.8253` (`Brier 0.1181`).
- **Orientation check (`blackout:orient`):** north-up (`engine_row = 63 - data_row`) beats flipped on `CAL01` `affected_now` (`0.9777` vs `0.9479` pooled ROC-AUC; cutoff 42: `0.9761` vs `0.9076`, cutoff 54: `0.9442` vs `0.8345`).
- **Calibration (`reports/blackout/calibration.json`):** `burnDuration=6, speedScale=-0.2, windUncertaintyScale=1.0, obsTempering=0.05`. In-sample `meanLL=0.1638` / LOCO-CV `meanLL=0.1675` (`AUC aff/burn/n3/n6 = 0.9796/0.9159/0.8862/0.9031`).
- **6-method `CAL01` evaluation (`reports/blackout/evaluation.md`, 300 particles, pooled 20,480 rows):**
  - Persistence (no physics): `AUC 0.5736`, `PR 0.2001`, `Brier 0.1161`, `LL 0.9513`
  - Thermal-only smoothing (no physics): `AUC 0.7162`, `PR 0.2972`, `Brier 0.0902`, `LL 0.3181`
  - Physics-only (`bo-4`): `AUC 0.9349`, `PR 0.5232`, `Brier 0.0457`, `LL 0.1471`
  - **Full assimilation (`bo-6`, `obsTempering=0.05`)**: **`AUC 0.9476`, `PR 0.5899`, `Brier 0.0416`, `LL 0.1386`** (0 fallbacks across all 15 cutoffs; 26.0 s total runtime for all 3 scenarios)
  - Assimilation (wind uncertainty OFF): `AUC 0.9511`, `PR 0.6031`, `Brier 0.0404`, `LL 0.1346` (slightly better on `CAL01`; uncertainty stays ON for blind scenarios)
  - Assimilation (`quality_hint` weighting): `AUC 0.9435`, `PR 0.5774`, `Brier 0.0426`, `LL 0.1429`
- **Simulated 6-unit dispatch (`reports/blackout/dispatch.json`, `U1..U6`, 10 seeds, 72 steps):**
  - 60-min delay (`t=6`): `none 3245.9 ha` vs `front 1566.6 ha` (-51.7%, 3/10 contained) vs **`mpc 1392.9 ha` (-57.1%, 4/10 contained)** vs `cf 2283.1 ha` (-29.7%, 0/10 contained)
  - 180-min delay (`t=18`): `none 3245.9 ha` vs `front 2830.9 ha` (-12.8%) vs **`mpc 2734.7 ha` (-15.8%)** vs `cf 2833.6 ha` (-12.7%), all 0/10 contained
- **Leakage & schema tests (`blackout:test`):** 5/5 passed (mutating/deleting `available_step > c` produces byte-identical forecasts; static check proves zero truth imports in `blackout_predict.ts`; CSV schema/bounds/non-burnable zeros verified for 61,440 rows in `submission/predictions_all.csv`).

## Key verified findings (synthetic data — full tables in `reports/`)

- **Multi-terrain robustness** (`[7, 11, 21, 42, 99]`, 5 seeds/terrain, pooled MPC vs stronger `front` baseline, Holm-Bonferroni `p_adj`):
  - `default`: **-59%** (`p_adj = 0.002`)
  - `wind_shift`: **-67%** (`p_adj = 0.002`)
  - `reduced_fleet`: **-61%** (`p_adj = 0.004`)
  - `dry_extreme`: **-41%** (`p_adj = 0.008`)
  - `multi_ignition`: **-25%** (`p_adj = 0.039`)
- **Exported synthetic ML world** (20 paired seeds, `reports/RESULTS.md`):
  - `mpc` vs `front`: `default` 107 vs 412 ha (-74%, `p_adj=0.007`), `multi_ignition` 244 vs 720 ha (-66%, `p_adj=0.027`), `wind_shift` 363 vs 624 ha (-42%, `p_adj=0.513`), `reduced_fleet` 711 vs 1422 ha (-50%, `p_adj=0.110`), `dry_extreme` 1878 vs 2235 ha (-16%, `p_adj=1.000`).
- **Stale vs live-threat plan-once ablation (critical finding):** `mpc_noreplan` (stale expired forecast) burned 877 ha in `default`, whereas `mpc_noreplan_live` (same plan-once targets, live threat refresh) burned 139 ha (`p_adj = 1.000` vs full `mpc` 107 ha). The earlier large replanning gap was largely an artifact of the expired forecast horizon.
- **Counterfactual CRN dispatch (`cf`):** verified feasible, deterministic, non-negative `MB`, and CRN variance-reducing — **however, `cf` did not beat `mpc`** (burned more in `default` 868 vs 107 ha, `p_adj=0.041`; `dry_extreme` 2832 vs 1878 ha, `p_adj=0.010`; `multi_ignition` 965 vs 244 ha, `p_adj=0.007`), due to shorter horizon/replan cadence (`Kc=8, Ke=10, H=8, R=6`), no local retargeting between replans, and holding distant crews in reserve when `MB < 0`.
- **Ensemble & firebreak ablations (`reports/ablations.md`, 50 seeds):**
  - Ensemble forecast shows **no significant gain** over static risk scoring in `wind_shift` (persistence: 356.9 vs 293.4 ha, `p=0.530`; known weather: 448.0 vs 293.4 ha, `p=0.150`) or `dry_extreme` (1926.0 vs 1925.8 ha, `p=0.988`).
  - Firebreak min-cut planner built `>0` cells in **0/50** `default` runs (terrain 7); settlements stayed below `burnProb < 0.03` within 12 steps in **200/201 checks** on unsuppressed `default`/`wind_shift`/`reduced_fleet` fires. Kept behind `useFirebreaks: false`.
- **Calibration (`reports/validation.md`):** synthetic recovery passed (`pBase` 21.5%, `kWind` 0.4%, `kSlope` 2.1% error vs 25% threshold). Real calibration awaits `data/export/history.json`.
- **Python synthetic dry-run (`reports/ignition_metrics.json`):** 163,840 rows (1.53% positive); LightGBM temporal holdout calibrated Brier `0.0203`, ROC-AUC `0.7851`, PR-AUC `0.0736` vs logistic baseline PR-AUC `0.1033` (expected on logistic synthetic labels).

## Deployment (optional public URL)

See [`docs/DEPLOY.md`](docs/DEPLOY.md) for hardened hosting configs (`Dockerfile`, `render.yaml`, `fly.toml`, optional `vercel.json`) and local demo tunnels (`scripts/share-demo.sh` / `scripts/share-demo.ps1`). The offline workflow above remains unchanged.

- **Serverless note (Vercel):** On serverless deployments, each function instance keeps its own in-memory rate limiter, concurrency gate, and simulate LRU cache — limits and cache hits are **not shared** across instances. Use a single-container host (Render or Fly.io) if you want shared per-instance limits and cache warmth.

## Documentation

`docs/WORLD_CONTRACT.md` · `docs/METHODOLOGY.md` · `docs/ASSUMPTIONS.md` · `docs/LIMITATIONS.md` · `docs/DATA_AUDIT.md` · `docs/DATA_QUALITY.md` · `docs/UI_GUIDE.md` · `docs/DEMO_SCRIPT.md` · `docs/DEPLOY.md` · `reports/RESULTS.md` · `reports/validation.md` · `reports/ablations.md`
