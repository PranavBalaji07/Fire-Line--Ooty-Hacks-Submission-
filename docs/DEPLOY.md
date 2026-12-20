# Fireline Deployment Guide

Fireline runs completely offline with no database required (`DATABASE_URL` unset). This guide covers building and running the hardened standalone Docker container, configuring environment variables, refreshing data/reports, and keeping the app safe on a public URL.

## Build & Run with Docker

```bash
# Build image
docker build -t fireline:latest .

# Run locally (no DATABASE_URL needed)
docker run --rm -p 3000:3000 \
  -e ENABLE_EVALUATE=0 \
  -e SIMULATE_RATE_LIMIT_PER_MIN=30 \
  -e MAX_CONCURRENT_SIM=2 \
  fireline:latest

# Verify with api-smoke in another terminal
BASE_URL=http://127.0.0.1:3000 npm run api-smoke
```

## Runtime Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `production` | Disables `/api/evaluate` unless `ENABLE_EVALUATE=1` |
| `APP_ROOT` | `process.cwd()` (`/app` in Docker) | Base directory containing `data/export/` and `reports/` |
| `PORT` | `3000` | HTTP port bound by Next.js standalone server |
| `HOSTNAME` | `0.0.0.0` | Listen address |
| `ENABLE_EVALUATE` | `0` | Set `1` only when you intentionally allow public evaluation (still capped at 20 seeds & 1 job at a time) |
| `SIMULATE_RATE_LIMIT_PER_MIN` | `30` | Per-IP token bucket limit for `POST /api/simulate` |
| `EVALUATE_RATE_LIMIT_PER_MIN` | `5` | Per-IP token bucket limit for `POST /api/evaluate` |
| `MAX_CONCURRENT_SIM` | `2` | Maximum simultaneous simulations in memory |
| `MAX_SIM_QUEUE` | `8` | Queued requests before returning `503 Retry-After` |
| `SIM_QUEUE_TIMEOUT_MS` | `10000` | Max queue wait before returning `503` |
| `DATABASE_URL` | unset | Optional PostgreSQL persistence; omit for offline file mode |

> **Important:** Rate limits, concurrency gates, and the deterministic simulate LRU cache (200 entries / 50 MB) are **per Node.js process instance**. Multi-instance or serverless hosts do not share them across instances.

## Runtime Data Files

API routes carry `turbopackIgnore` comments, so Next.js file tracing does **not** automatically bundle `data/export/` or `reports/`. The `Dockerfile` copies them explicitly into `/app`:

- `data/export/world.json`, `data/export/weather.json`
- `reports/summary.json`, `reports/RESULTS.md`, `reports/ignition_metrics.json`, `reports/data_quality.json`, `reports/ablations.json`, `reports/validation.md`, `reports/figures/*.png`
- `public/replays/*.json` (precomputed instant replays, copied automatically with `public/`)

## Refreshing Data & Reports (when real data arrives)

1. Place approved real datasets under `data/raw/` and run the Python pipeline to regenerate `data/export/` and `reports/ignition_metrics.json`, `reports/data_quality.json`, `reports/figures/*.png`.
2. Re-run calibration, evaluation, and ablations:
   ```bash
   npm run selftest
   npm run calibrate
   npm run evaluate -- 50
   npx tsx scripts/ablations.ts 50
   ```
3. Regenerate instant replays so they match the new world hash (see Replays section below).
4. Rebuild the Docker image (`docker build -t fireline:latest .`) and redeploy.
