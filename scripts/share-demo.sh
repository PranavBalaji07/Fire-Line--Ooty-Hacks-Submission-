#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-3000}"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "ERROR: 'cloudflared' is not installed or not in PATH."
  echo "Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  echo "  macOS:   brew install cloudflared"
  echo "  Debian:  apt-get install cloudflared (or download .deb release)"
  exit 1
fi

if [ ! -d ".next" ]; then
  echo "Building production app first..."
  npm run build
fi

echo "Starting Fireline production server on http://127.0.0.1:${PORT} (offline mode, ENABLE_EVALUATE=0)..."
NODE_ENV=production ENABLE_EVALUATE=0 PORT="${PORT}" npm start &
SERVER_PID=$!

cleanup() {
  echo "Stopping local server (PID ${SERVER_PID})..."
  kill "${SERVER_PID}" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

for i in $(seq 1 30); do
  if node -e "fetch('http://127.0.0.1:${PORT}/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    break
  fi
  sleep 1
done

echo ""
echo "Opening Cloudflare quick tunnel to http://localhost:${PORT}..."
echo "Keep this terminal open and your laptop awake. Look for the *.trycloudflare.com URL below:"
echo ""
cloudflared tunnel --url "http://localhost:${PORT}"
