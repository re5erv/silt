@echo off
rem Starts SILT. The first run installs Electron (needs Node.js from https://nodejs.org).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing Electron, this happens only on the first run...
  call npm install
  if errorlevel 1 (
    echo npm install failed. See the message above.
    pause
    exit /b 1
  )
)
call npm start
if errorlevel 1 pause
