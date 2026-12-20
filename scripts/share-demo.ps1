<#
.SYNOPSIS
  Start the Fireline production build locally and expose it via a Cloudflare quick tunnel.
#>
param(
  [int]$Port = 3000
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Host "ERROR: 'cloudflared' is not installed or not in PATH." -ForegroundColor Red
  Write-Host "Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  Write-Host "  Windows (winget): winget install --id Cloudflare.cloudflared"
  exit 1
}

if (-not (Test-Path ".next")) {
  Write-Host "Building production app first..."
  npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$env:NODE_ENV = "production"
$env:ENABLE_EVALUATE = "0"
$env:PORT = "$Port"
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue

Write-Host "Starting Fireline production server on http://127.0.0.1:$Port (ENABLE_EVALUATE=0)..."
$server = Start-Process -FilePath "npm.cmd" -ArgumentList "start" -PassThru -NoNewWindow

try {
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2
      if ($r.ok) { $ready = $true; break }
    } catch {
      Start-Sleep -Seconds 1
    }
  }
  if (-not $ready) {
    throw "Local server did not become healthy on port $Port within 30s."
  }

  Write-Host ""
  Write-Host "Opening Cloudflare quick tunnel to http://localhost:$Port..." -ForegroundColor Green
  Write-Host "Keep this window open and your laptop awake. Look for the *.trycloudflare.com URL below:"
  Write-Host ""
  & cloudflared tunnel --url "http://localhost:$Port"
} finally {
  if ($server -and -not $server.HasExited) {
    Write-Host "Stopping local server (PID $($server.Id))..."
    Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  }
}
