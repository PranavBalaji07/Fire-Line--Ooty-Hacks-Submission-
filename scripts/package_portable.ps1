<#
.SYNOPSIS
  Build a self-contained offline Windows portable bundle of Fireline (no internet, no database).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/package_portable.ps1 -IncludeNode
#>
param(
  [string]$OutDir = "dist\fireline-portable",
  [switch]$IncludeNode,
  [switch]$SkipBuild,
  [switch]$NoZip
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

if (-not $SkipBuild) {
  Write-Host "Running production build (next build)..."
  npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$StandaloneDir = Join-Path $RepoRoot ".next\standalone"
$StaticDir = Join-Path $RepoRoot ".next\static"
if (-not (Test-Path (Join-Path $StandaloneDir "server.js"))) {
  throw "Missing .next\standalone\server.js. Run without -SkipBuild first."
}
if (-not (Test-Path $StaticDir)) {
  throw "Missing .next\static. Run without -SkipBuild first."
}

$TargetDir = if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $RepoRoot $OutDir }
$ZipPath = "$TargetDir.zip"

if (Test-Path $TargetDir) {
  Write-Host "Removing previous bundle directory: $TargetDir"
  Remove-Item -Recurse -Force $TargetDir
}
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

Write-Host "Copying standalone server..."
Copy-Item -Recurse -Force (Join-Path $StandaloneDir "*") $TargetDir

Write-Host "Copying static client assets..."
$TargetStaticParent = Join-Path $TargetDir ".next"
New-Item -ItemType Directory -Force -Path $TargetStaticParent | Out-Null
Copy-Item -Recurse -Force $StaticDir (Join-Path $TargetStaticParent "static")

foreach ($folder in @("public", "submission", "configs", "reports")) {
  $src = Join-Path $RepoRoot $folder
  if (Test-Path $src) {
    Write-Host "Copying $folder\..."
    $dst = Join-Path $TargetDir $folder
    if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
    Copy-Item -Recurse -Force $src $dst
  }
}

# Ensure complete exported contract & CAL01 truth (when present locally)
$ExportSrc = Join-Path $RepoRoot "data\export"
if (Test-Path $ExportSrc) {
  Write-Host "Copying data\export\..."
  $ExportDst = Join-Path $TargetDir "data\export"
  if (Test-Path $ExportDst) { Remove-Item -Recurse -Force $ExportDst }
  New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "data") | Out-Null
  Copy-Item -Recurse -Force $ExportSrc $ExportDst
}

$CalTruth = Join-Path $RepoRoot "data\raw\blackout\calibration_truth.csv"
if (Test-Path $CalTruth) {
  $TruthDstDir = Join-Path $TargetDir "data\raw\blackout"
  New-Item -ItemType Directory -Force -Path $TruthDstDir | Out-Null
  Copy-Item -Force $CalTruth (Join-Path $TruthDstDir "calibration_truth.csv")
}

if ($IncludeNode) {
  $NodeExe = (Get-Command node -ErrorAction Stop).Source
  $RuntimeDir = Join-Path $TargetDir "runtime"
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  Write-Host "Bundling Node runtime: $NodeExe"
  Copy-Item -Force $NodeExe (Join-Path $RuntimeDir "node.exe")
}

# Double-click launcher inside the portable bundle
$StartBat = @'
@echo off
setlocal EnableDelayedExpansion
title FIRELINE Offline Command Centre
cd /d "%~dp0"

set "PORT=3000"
if not "%~1"=="" set "PORT=%~1"
set "HOSTNAME=127.0.0.1"
set "ENABLE_LAN=0"
if /I "%~2"=="--lan" (
  set "HOSTNAME=0.0.0.0"
  set "ENABLE_LAN=1"
)

set "NODE_BIN="
if exist "%~dp0runtime\node.exe" (
  set "NODE_BIN=%~dp0runtime\node.exe"
) else (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE_BIN=node"
)

if "%NODE_BIN%"=="" (
  echo ERROR: Neither runtime\node.exe nor system Node.js was found.
  echo Install Node.js 20+ or rebuild this bundle with -IncludeNode.
  pause
  exit /b 1
)

set "NODE_ENV=production"
set "APP_ROOT=%~dp0"
set "ENABLE_EVALUATE=0"
set "DATABASE_URL="

echo ========================================================
echo   FIRELINE - Offline Wildfire Simulation Dashboard
echo ========================================================
echo Starting on http://127.0.0.1:%PORT%/#overview
if "%ENABLE_LAN%"=="1" (
  echo LAN sharing enabled on 0.0.0.0:%PORT% (same Wi-Fi/hotspot)
  for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /C:"IPv4 Address"') do (
    set "IP=%%a"
    set "IP=!IP: =!"
    echo   LAN URL: http://!IP!:%PORT%/#overview
  )
)
echo Keep this window open while using the dashboard.
echo Press Ctrl+C in this window to stop the server.
echo.

start "" /b powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if ($r.ok) { Start-Process 'http://127.0.0.1:%PORT%/#overview'; break } } catch {}; Start-Sleep -Milliseconds 500 }"

"%NODE_BIN%" "%~dp0server.js"
if errorlevel 1 (
  echo.
  echo Server stopped with an error. Check if port %PORT% is already in use.
  pause
)
'@
Set-Content -Path (Join-Path $TargetDir "start-fireline.bat") -Value $StartBat -Encoding ASCII

$LanBat = @'
@echo off
call "%~dp0start-fireline.bat" 3000 --lan
'@
Set-Content -Path (Join-Path $TargetDir "start-fireline-lan.bat") -Value $LanBat -Encoding ASCII

$Readme = @'
FIRELINE Portable Offline Bundle (Windows)
==========================================

No internet connection, no database, and no npm install required.

How to run:
1. Double-click start-fireline.bat
   (opens http://127.0.0.1:3000/#overview automatically).
2. To share with devices on the same Wi-Fi or mobile hotspot,
   double-click start-fireline-lan.bat and open the printed LAN URL.
3. Custom port example from Command Prompt:
   start-fireline.bat 3050

How to stop:
- Press Ctrl+C in the launcher console window, or close the window.

Data handling notice:
- This local bundle contains data/export/ (including cleaned PS1 Blackout
  packets) and data/raw/blackout/calibration_truth.csv if present on the
  source machine. Keep it local unless redistribution is permitted by
  the dataset terms.
- Official PS 01 brief notes: "Synthetic benchmark only."

Runtime:
- Uses bundled runtime\node.exe if present, otherwise system Node.js.
'@
Set-Content -Path (Join-Path $TargetDir "README-PORTABLE.txt") -Value $Readme -Encoding ASCII

$SizeBytes = (Get-ChildItem -Recurse -File $TargetDir | Measure-Object -Property Length -Sum).Sum
$SizeMB = [Math]::Round($SizeBytes / 1MB, 1)
Write-Host "Portable folder ready: $TargetDir ($SizeMB MB uncompressed)"

if (-not $NoZip) {
  if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
  Write-Host "Compressing to $ZipPath ..."
  Compress-Archive -Path $TargetDir -DestinationPath $ZipPath -CompressionLevel Optimal
  $ZipMB = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
  Write-Host "Portable zip ready: $ZipPath ($ZipMB MB)"
}
