@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\yaml\package.json" (
  echo Installing local workspace dependencies...
  call npm.cmd install --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node apps\local\server\index.mjs
if errorlevel 1 pause
endlocal
