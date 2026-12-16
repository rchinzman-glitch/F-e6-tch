@echo off
rem Starts e6 desktop. First run installs its dependencies (needs Node.js).
cd /d "%~dp0"
if not exist node_modules\electron (
  echo Installing dependencies, one time...
  call npm install || (pause & exit /b 1)
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
