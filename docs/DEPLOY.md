# Fireline Deployment Guide

Fireline runs completely offline with no database required (`DATABASE_URL` unset). The public URL is strictly an extra on top of `npm start`.

## Choose One Hosting Option

| Option | Stability | Cold starts | Cost | Setup time | Best for |
|---|---|---|---|---|---|
| **Cloudflare quick tunnel** (`scripts/share-demo.*`) | Depends on laptop & Wi-Fi | None while running | Free | ~2 min | Same-day hackathon demo, zero cloud account |
| **Render** (`render.yaml`, Docker) | High (single container) | Free tier sleeps when idle; Starter stays warm | Free / low monthly | ~5–10 min | Easy Git-connected public link |
| **Fly.io** (`fly.toml`, Docker) | High (`min_machines_running = 1`) | None when kept running | Low monthly (check current pricing) | ~10 min | Demo days needing zero cold start & shared cache |
| **Vercel** (`vercel.json`, optional) | High for static/cached assets | Serverless function cold starts | Free / paid tiers | ~5 min | Optional; note limits/cache are **per instance** |

> **Idle-sleep warning:** Many free hosting tiers sleep after inactivity. Always warm up the deployed URL (hit `/api/health` and open `#overview` / `#sim`) **2–3 minutes before presenting** to judges.

## What Must NOT Be Exposed Publicly

- **Do NOT publicly host real organiser/partner datasets** in `data/export/`, `reports/`, or `public/replays/` unless the hackathon's data terms explicitly allow public redistribution.
- **Do NOT commit secrets** (`.env`, API keys, database URLs, tokens). Fireline requires zero secrets in offline file mode.
- **Do NOT enable `ENABLE_EVALUATE=1` on a public URL** unless strictly needed; even then it caps `nSeeds` at `20` and allows only one job at a time.
- The current **SYNTHETIC DATA** artifacts are safe to share publicly.

## Option A — Cloudflare Quick Tunnel (laptop demo)

Requires `cloudflared` installed locally. Keeps running only while your laptop is awake and connected.

```bash
# macOS / Linux
bash scripts/share-demo.sh

# Windows PowerShell
powershell -ExecutionPolicy Bypass -File scripts/share-demo.ps1
```

Wait for the printed `https://<random>.trycloudflare.com` URL and share that link. Both scripts start `npm start` with `NODE_ENV=production` and `ENABLE_EVALUATE=0` and stop the local server when you press `Ctrl+C`.

## Option B — Render (Docker Blueprint)

1. Push the repository to GitHub (verify `node_modules/`, `.next/`, and `python/.venv/` are excluded).
2. In Render, choose **New → Blueprint** and select your repository.
3. Render reads [`render.yaml`](../render.yaml) (service name placeholder: `fireline-demo`, Docker runtime, health check `/api/health`, `ENABLE_EVALUATE=0`, no database).
4. Optional for demo day: upgrade the plan from `free` to `starter` to prevent idle sleep.
5. After deploy completes, copy your `https://<service>.onrender.com` URL and run `prod_smoke.ts`.

## Option C — Fly.io (Docker)

1. Install `flyctl` and sign in locally (`fly auth login`).
2. Edit `app = "your-fireline-app-name"` in [`fly.toml`](../fly.toml) to a unique app name (and adjust `primary_region` if desired).
3. Launch / deploy:
   ```bash
   fly launch --no-deploy --copy-config
   fly deploy
   ```
4. `fly.toml` runs a single `shared-cpu-1x` (`512mb`) machine with `min_machines_running = 1` and HTTP health checks on `/api/health`.
5. Run `prod_smoke.ts` against `https://<your-app-name>.fly.dev`.

## Option D — Vercel (Optional Serverless Variant)

- [`vercel.json`](../vercel.json) sets `maxDuration: 30` and `memory: 1024` for `src/app/api/simulate/route.ts`.
- [`next.config.ts`](../next.config.ts) sets `outputFileTracingIncludes` for `./data/export/**` and `./reports/**` so file-backed API routes keep their artifacts.
- **Caveat:** Serverless instances do **not** share the in-memory rate limiter, concurrency gate, or LRU cache. Verify `/api/health`, `/api/world`, `/api/results`, and `/api/reports/figures/shap_summary.png` after deploying.

## Local Docker Build & Run

```bash
docker build -t fireline:latest .

docker run --rm -p 3000:3000 \
  -e ENABLE_EVALUATE=0 \
  -e SIMULATE_RATE_LIMIT_PER_MIN=30 \
  -e MAX_CONCURRENT_SIM=2 \
  fireline:latest

BASE_URL=http://127.0.0.1:3000 npm run api-smoke
```

## Runtime Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `production` | Disables `/api/evaluate` unless `ENABLE_EVALUATE=1` |
| `APP_ROOT` | `process.cwd()` (`/app` in Docker) | Base directory containing `data/export/` and `reports/` |
| `PORT` | `3000` | HTTP port bound by Next.js standalone server |
| `HOSTNAME` | `0.0.0.0` | Listen address |
| `ENABLE_EVALUATE` | `0` | Set `1` only to allow guarded live evaluation (`nSeeds <= 20`, 1 job at a time) |
| `SIMULATE_RATE_LIMIT_PER_MIN` | `30` | Per-IP token bucket limit for `POST /api/simulate` |
| `EVALUATE_RATE_LIMIT_PER_MIN` | `5` | Per-IP token bucket limit for `POST /api/evaluate` |
| `MAX_CONCURRENT_SIM` | `2` | Maximum simultaneous simulations in memory |
| `MAX_SIM_QUEUE` | `8` | Queued requests before returning `503 Retry-After` |
| `SIM_QUEUE_TIMEOUT_MS` | `10000` | Max queue wait before returning `503` |
| `DATABASE_URL` | unset | Optional PostgreSQL persistence; omit for offline file mode |

## Refreshing Data, Reports & Precomputed Replays

1. Place approved datasets under `data/raw/` and run the Python pipeline to regenerate `data/export/` and `reports/ignition_metrics.json`, `reports/data_quality.json`, `reports/figures/*.png`.
2. Re-run checks, calibration, evaluation, ablations, and replays:
   ```bash
   npm run selftest
   npm run calibrate
   npm run evaluate -- 50
   npx tsx scripts/ablations.ts 50
   npm run replays
   ```
3. Rebuild and redeploy. Replays embed the active world/input hashes in `public/replays/index.json` so stale replays are automatically detected and ignored by the UI.

## One-Page Demo-Day Checklist

- **URL to share:** `https://<your-deployed-host>/#overview` (confirm `SYNTHETIC DATA` or approved `REAL DATA` badge is visible in the header).
- **2–3 min warm-up:**
  1. Run `npx tsx scripts/prod_smoke.ts https://<your-deployed-host>` and confirm all checks pass (security headers, `X-Cache: HIT`, figures `200 image/png`, p50/p95 latency, zero 5xx).
  2. Open `/#overview`, click **Tour**, step through **Simulation** (`default` seed `101` loads from instant replay), **Results**, and **Method & data** so browser assets and server caches are warm.
- **Data-terms check:** Verify you are NOT exposing restricted organiser data publicly before sharing the link.
- **Fallback plan (if live host slows or sleeps):**
  1. Default scenarios (`default`, `wind_shift`, `reduced_fleet`, `dry_extreme`, `multi_ignition`) for `greedy`, `front`, `mpc`, `cf` on seed `101` load instantly from `/replays/*.json` with an **instant replay** chip.
  2. If the host itself is down, run `npm start` locally (works offline with zero internet) and share via `scripts/share-demo.ps1` (Windows) or `scripts/share-demo.sh` (macOS/Linux).
- **Rollback to previous deploy:**
  - **Render:** Dashboard → Service → **Events** → select previous green deploy → **Rollback**.
  - **Fly.io:** `fly releases` → `fly deploy --image <previous-image-ref>`.
  - **Vercel:** Dashboard → **Deployments** → previous deploy → **Promote to Production**.
- **Where to read logs:**
  - **Render:** Dashboard → Service → **Logs** (look for `[api/simulate]` or `[api/evaluate]`).
  - **Fly.io:** `fly logs -a <your-app-name>`.
  - **Vercel:** Dashboard → **Logs** (filter by `/api/simulate`).
  - **Local Docker:** `docker logs -f <container-id>`.
