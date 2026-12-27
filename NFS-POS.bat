@echo off
setlocal EnableExtensions
title NFS-POS
cd /d "%~dp0"

echo ============================================
echo   NFS-POS - starting your shop panel
echo ============================================
echo.

rem ============================================================
rem  NFS-POS zero-setup launcher.
rem  Double-click: installs Docker Desktop if missing, creates
rem  settings (.env) with a random token, starts the panel and
rem  opens your browser. Safe to re-run any time.
rem ============================================================

rem --- 1. Docker installed? If not, install it automatically ---------------
where docker >nul 2>nul
if not errorlevel 1 goto docker_installed

echo Docker is not installed. Installing Docker Desktop automatically...
echo ^(One time only. This can take several minutes.^)
echo.

rem Installing needs administrator rights. Relaunch elevated if needed.
net session >nul 2>nul
if errorlevel 1 (
  echo Asking for administrator permission - please click Yes...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevated' -Verb RunAs"
  if errorlevel 1 (
    echo.
    echo [X] Administrator permission was not given, so Docker cannot install.
    echo     Right-click NFS-POS.bat, choose "Run as administrator", and try again.
    echo.
    pause
    exit /b 1
  )
  echo Continuing in the administrator window...
  exit /b 0
)

set "INSTALL_OK="

rem Preferred: winget (built into Windows 10/11).
where winget >nul 2>nul
if errorlevel 1 goto try_direct_download
echo Installing with winget...
winget install -e --id Docker.DockerDesktop --silent --accept-package-agreements --accept-source-agreements
if not errorlevel 1 set "INSTALL_OK=1"
if defined INSTALL_OK goto install_done
echo [!] winget install did not finish. Trying direct download...

:try_direct_download
echo Downloading Docker Desktop installer...
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Uri 'https://desktop.docker.com/win/main/amd64/Docker%%20Desktop%%20Installer.exe' -OutFile \"$env:TEMP\DockerDesktopInstaller.exe\" } catch { exit 1 }"
if errorlevel 1 goto install_failed
echo Installing Docker Desktop ^(quiet mode^)...
"%TEMP%\DockerDesktopInstaller.exe" install --quiet --accept-license
if errorlevel 1 goto install_failed
set "INSTALL_OK=1"

:install_done
rem Make docker usable in this window without restarting the terminal.
set "PATH=%ProgramFiles%\Docker\Docker\resources\bin;%LocalAppData%\Programs\DockerDesktop\resources\bin;%PATH%"
where docker >nul 2>nul
if errorlevel 1 goto restart_needed
echo [OK] Docker Desktop installed.
goto docker_installed

:restart_needed
echo.
echo [!] Docker Desktop installed, but Windows needs a restart to finish
echo     ^(this enables WSL2, which Docker needs^).
echo.
echo     1. Restart the computer.
echo     2. Double-click NFS-POS.bat again - it will continue automatically.
echo.
pause
exit /b 0

:install_failed
echo.
echo [X] Docker Desktop could not be installed automatically.
echo     Check your internet connection and free disk space, then
echo     double-click NFS-POS.bat again.
echo     Manual option: https://www.docker.com/products/docker-desktop/
echo.
pause
exit /b 1

:docker_installed
rem --- 2. Docker running? Start Docker Desktop and wait --------------------
docker info >nul 2>nul
if not errorlevel 1 goto docker_ready

echo Docker is installed but not running. Starting Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
if exist "%LocalAppData%\Programs\DockerDesktop\Docker Desktop.exe" start "" "%LocalAppData%\Programs\DockerDesktop\Docker Desktop.exe"

set /a tries=0
:wait_docker
timeout /t 3 /nobreak >nul
docker info >nul 2>nul
if not errorlevel 1 goto docker_ready
set /a tries+=1
if %tries% GEQ 60 goto docker_timeout
goto wait_docker

:docker_timeout
echo.
echo [X] Docker did not start in time.
echo     If Docker Desktop shows a first-run setup or asks to restart
echo     for WSL2, finish that, restart if asked, then double-click
echo     NFS-POS.bat again.
echo.
pause
exit /b 1

:docker_ready
echo [OK] Docker is running.

rem --- 3. Zero-setup .env (first run only, never overwritten) --------------
if exist ".env" goto env_exists
echo First run: creating settings file ^(.env^) with a random security token...
powershell -NoProfile -Command "$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $t = -join ($b | ForEach-Object { $_.ToString('x2') }); $lines = @('# Created automatically by NFS-POS.bat on first run. Keep this file private.', '# Unique per-install secret for in-app updates. Do not share it.', \"UPDATER_TOKEN=$t\", 'UPDATE_CHECK_ENABLED=false', 'HOST_PORT=1994'); Set-Content -Path '.env' -Value $lines -Encoding ascii"
if errorlevel 1 (
  echo [!] Could not create .env. NFS-POS will still run;
  echo     in-app updates stay disabled until .env exists ^(see .env.example^).
) else (
  echo [OK] Settings created. No manual setup needed.
)
goto env_done

:env_exists
findstr /r /b /c:"UPDATER_TOKEN=." ".env" >nul 2>nul
if errorlevel 1 (
  echo [!] Your .env has no UPDATER_TOKEN, so in-app updates stay disabled.
  echo     Everything else works. See .env.example to enable updates.
)
:env_done

rem --- 4. Low-end detection: 3 GB RAM or less uses the low-end profile -----
set "COMPOSE_FILES=-f docker-compose.yml"
for /f %%g in ('powershell -NoProfile -Command "try { [math]::Floor((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB) } catch { }"') do set "RAM_GB=%%g"
if defined RAM_GB if %RAM_GB% LEQ 3 (
  echo [OK] Low-memory PC detected ^(%RAM_GB% GB RAM^) - using low-end profile.
  set "COMPOSE_FILES=-f docker-compose.yml -f docker-compose.lowend.yml"
)

rem --- 5. Port (default 1994, overridable in .env) --------------------------
set "PORT=1994"
if exist ".env" (
  for /f "tokens=1,2 delims==" %%a in ('findstr /b /i "HOST_PORT=" ".env" 2^>nul') do set "PORT=%%b"
)

rem --- 5b. Visible data folder: migrate old Docker volume into .\data -----
rem One-time, idempotent, never overwrites an existing data\pos.db. The old
rem volume is kept untouched as a backup.
if not exist "data" mkdir "data"
if exist "data\pos.db" goto data_ready
set "OLD_VOL="
for %%v in (nfs-pos_data nodedr-pos_data) do (
  if not defined OLD_VOL (
    docker volume inspect %%v >nul 2>nul
    if not errorlevel 1 set "OLD_VOL=%%v"
  )
)
if not defined OLD_VOL goto data_ready
set "HELPER=alpine:latest"
docker image inspect nfs-pos-backend:latest >nul 2>nul
if not errorlevel 1 set "HELPER=nfs-pos-backend:latest"
docker run --rm -v %OLD_VOL%:/from:ro %HELPER% test -f /from/pos.db >nul 2>nul
if errorlevel 1 goto data_ready
echo Found your existing shop data in Docker volume %OLD_VOL%.
echo Copying it into the visible data folder ^(volume kept as backup^)...
docker stop nfs-pos-backend >nul 2>nul
docker run --rm -v %OLD_VOL%:/from:ro -v "%CD%\data:/to" %HELPER% sh -c "cp -a /from/. /to/"
if exist "data\pos.db" (
  echo [OK] Shop data copied to .\data - back up by copying that folder.
) else (
  echo [X] Copy did not produce data\pos.db. Data is still safe in the volume.
  echo     Check disk space, then double-click NFS-POS.bat again.
  pause
  exit /b 1
)
:data_ready

rem --- 6. Start the stack (builds images on first run) ----------------------
echo Starting NFS-POS... ^(first run downloads/builds and can take a few minutes^)
docker compose %COMPOSE_FILES% up -d --build
if errorlevel 1 (
  echo.
  echo [X] NFS-POS failed to start. The error is shown above.
  echo     Common fixes: free disk space, check nothing else is
  echo     using port %PORT%, then double-click NFS-POS.bat again.
  echo.
  pause
  exit /b 1
)

rem --- 7. Wait for the panel, then open the browser -------------------------
echo Waiting for the panel at http://localhost:%PORT% ...
set /a tries=0
:wait_panel
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:%PORT%/login).StatusCode } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 goto panel_ready
set /a tries+=1
if %tries% GEQ 60 goto panel_timeout
timeout /t 2 /nobreak >nul
goto wait_panel

:panel_timeout
echo.
echo [!] Panel is taking long. It may still be starting.
echo     Try opening http://localhost:%PORT% in your browser in a minute.
echo     Logs: docker compose %COMPOSE_FILES% logs -f
echo.
pause
exit /b 1

:panel_ready
echo.
echo [OK] NFS-POS is running: http://localhost:%PORT%
echo      First time? The panel will ask you to create your admin account.
echo      Other phones/tablets on the same Wi-Fi can open this PC's
echo      IP address with port %PORT% ^(for example http://192.168.1.10:%PORT%^).
echo.
start "" "http://localhost:%PORT%"
endlocal
