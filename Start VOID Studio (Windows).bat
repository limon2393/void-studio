@echo off
title VOID Studio Manager
cd /d "%~dp0"
echo.
echo   Starting VOID Studio Manager...
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed yet.
  echo   1. Go to https://nodejs.org and download the LTS version for Windows.
  echo   2. Install it, then double-click this file again.
  echo.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
node server.js
echo.
echo   VOID Studio has stopped.
pause
