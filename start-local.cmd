@echo off
setlocal
cd /d "%~dp0"
node apps\local\server\index.mjs
if errorlevel 1 pause
endlocal
