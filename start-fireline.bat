@echo off
setlocal EnableDelayedExpansion
title FIRELINE Offline Launcher
cd /d "%~dp0"

set "PORT=3000"
if not "%~1"=="" set "PORT=%~1"
set "HOSTNAME=127.0.0.1"
if /I "%~2"=="--lan" set "HOSTNAME=0.0.0.0"

set "NODE_ENV=production"
set "APP_ROOT=%~dp0"
set "ENABLE_EVALUATE=0"
set "DATABASE_URL="

if not exist "%~dp0.next\standalone\server.js" (
  echo Standalone build not found. Building Fireline...
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo ========================================================
echo   FIRELINE - Offline Wildfire Simulation Dashboard
echo ========================================================
echo Starting on http://127.0.0.1:%PORT%/#overview
if "%HOSTNAME%"=="0.0.0.0" (
  echo LAN mode enabled - share the URL below on the same Wi-Fi/hotspot:
  for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /C:"IPv4 Address"') do (
    set "IP=%%a"
    set "IP=!IP: =!"
    echo   http://!IP!:%PORT%/#overview
  )
)
echo Keep this window open. Press Ctrl+C to stop.
echo.

start "" /b powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if ($r.ok) { Start-Process 'http://127.0.0.1:%PORT%/#overview'; break } } catch {}; Start-Sleep -Milliseconds 500 }"

call npm start -- -H %HOSTNAME% -p %PORT%
if errorlevel 1 (
  echo.
  echo Server stopped with an error. Check if port %PORT% is already in use.
  pause
)
