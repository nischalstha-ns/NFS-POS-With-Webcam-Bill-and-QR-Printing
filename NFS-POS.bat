@echo off
setlocal EnableExtensions
title NFS-POS
cd /d "%~dp0"

echo ============================================
echo   NFS-POS - starting your shop panel
echo ============================================
echo.

rem --- 1. Docker installed? -------------------------------------------------
where docker >nul 2>nul
if errorlevel 1 (
  echo [X] Docker is not installed on this computer.
  echo.
  echo     NFS-POS runs inside Docker so it works offline on any PC.
  echo     1. Install Docker Desktop from: https://www.docker.com/products/docker-desktop/
  echo     2. Restart the computer if it asks.
  echo     3. Double-click NFS-POS.bat again.
  echo.
  pause
  exit /b 1
)

rem --- 2. Docker running? Try to start Docker Desktop and wait -------------
docker info >nul 2>nul
if errorlevel 1 (
  echo Docker is installed but not running. Starting Docker Desktop...
  if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
    start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
  ) else if exist "%LocalAppData%\Programs\DockerDesktop\Docker Desktop.exe" (
    start "" "%LocalAppData%\Programs\DockerDesktop\Docker Desktop.exe"
  )
  set /a tries=0
  :waitdocker
  timeout /t 3 /nobreak >nul
  docker info >nul 2>nul
  if not errorlevel 1 goto dockerready
  set /a tries+=1
  if %tries% GEQ 40 (
    echo.
    echo [X] Docker did not start in time.
    echo     Open Docker Desktop manually, wait until it says "Running",
    echo     then double-click NFS-POS.bat again.
    echo.
    pause
    exit /b 1
  )
  goto waitdocker
)
:dockerready
echo [OK] Docker is running.

rem --- 3. Low-end detection: 3 GB RAM or less uses the low-end profile -----
set "COMPOSE_FILES=-f docker-compose.yml"
for /f "tokens=2 delims==" %%m in ('wmic ComputerSystem get TotalPhysicalMemory /value 2^>nul ^| find "="') do set "RAM_BYTES=%%m"
if defined RAM_BYTES (
  rem Compare in GB to avoid 32-bit overflow in set /a.
  for /f %%g in ('powershell -NoProfile -Command "[math]::Floor(%RAM_BYTES%/1GB)"') do set "RAM_GB=%%g"
  if defined RAM_GB if %RAM_GB% LEQ 3 (
    echo [OK] Low-memory PC detected ^(%RAM_GB% GB RAM^) - using low-end profile.
    set "COMPOSE_FILES=-f docker-compose.yml -f docker-compose.lowend.yml"
  )
)

rem --- 4. Port (default 1994, overridable in .env) --------------------------
set "PORT=1994"
if exist ".env" (
  for /f "tokens=1,2 delims==" %%a in ('findstr /b /i "HOST_PORT=" ".env" 2^>nul') do set "PORT=%%b"
)

rem --- 5. Start the stack (builds images on first run) ----------------------
echo Starting NFS-POS... ^(first run builds images and can take a few minutes^)
docker compose %COMPOSE_FILES% up -d --build
if errorlevel 1 (
  echo.
  echo [X] NFS-POS failed to start. The error is shown above.
  echo     Common fixes: start Docker Desktop, free disk space,
  echo     or check nothing else is using port %PORT%.
  echo.
  pause
  exit /b 1
)

rem --- 6. Wait for the panel, then open the browser -------------------------
echo Waiting for the panel at http://localhost:%PORT% ...
set /a tries=0
:waitpanel
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:%PORT%/login).StatusCode } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 goto panelready
set /a tries+=1
if %tries% GEQ 60 (
  echo.
  echo [!] Panel is taking long. It may still be starting.
  echo     Try opening http://localhost:%PORT% in your browser in a minute.
  echo     Logs: docker compose %COMPOSE_FILES% logs -f
  echo.
  pause
  exit /b 1
)
timeout /t 2 /nobreak >nul
goto waitpanel

:panelready
echo.
echo [OK] NFS-POS is running: http://localhost:%PORT%
echo      Other phones/tablets on the same Wi-Fi can open this PC's
echo      IP address with port %PORT% ^(for example http://192.168.1.10:%PORT%^).
echo.
start "" "http://localhost:%PORT%"
endlocal
