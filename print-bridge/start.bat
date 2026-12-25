@echo off
setlocal
rem NFS-POS print bridge launcher (Windows).
rem Requires Node.js >= 20. No npm install needed: zero dependencies.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo Node.js ^>= 20 is required.
  node --version
  pause
  exit /b 1
)

rem server.js prints the bridge URL and token at startup.
node server.js
if errorlevel 1 pause
endlocal
