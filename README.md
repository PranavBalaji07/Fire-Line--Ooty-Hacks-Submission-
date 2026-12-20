# 🔥 FIRELINE — wildfire simulation & containment intelligence (Ooty Hacks 2026, Mission 01)

> **DATA SOURCE STATUS: SYNTHETIC (Phase C pending)** — `data/raw/` does not yet contain the organisers' core dataset. The Python ML pipeline runs end-to-end on a synthetic 40-day × 64×64 table (`meta.source = "synthetic"`, `meta.risk_source = "model"`), and the dashboard displays a visible **SYNTHETIC DATA** badge on every page. No synthetic metric is presented as real-world performance.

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
```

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
