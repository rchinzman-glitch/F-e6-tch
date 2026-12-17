@echo off
rem Starts F-e6-tch. First run installs its dependencies (needs Node.js), exactly as
rem package-lock.json lists them.
cd /d "%~dp0"
if not exist node_modules\electron (
  echo Installing dependencies, one time...
  call npm ci || (pause & exit /b 1)
)
rem Newer npm can skip install scripts; Electron's own fetches its program.
if not exist node_modules\electron\dist\electron.exe (
  call node node_modules\electron\install.js || (pause & exit /b 1)
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
