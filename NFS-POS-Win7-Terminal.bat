@echo off
setlocal EnableExtensions
title NFS-POS - Windows 7 Terminal Mode
echo ============================================================
echo   NFS-POS Windows 7 Terminal Mode
echo ============================================================
echo.
echo Windows 7 cannot run Docker Desktop or Node 20.9+ server.
echo This PC will open NFS-POS running on ANOTHER device
echo on the same shop Wi-Fi / LAN (laptop, mini-PC, Raspberry Pi).
echo.
echo For server on THIS pc, install antiX/MX Linux instead.
echo See docs\WINDOWS7-LIGHTWEIGHT.md
echo.
set "SERVER="
set /p SERVER=Enter server IP (example 192.168.1.10) or press Enter for localhost: 
if "%SERVER%"=="" set "SERVER=localhost"
set "URL=http://%SERVER%:1994"
echo.
echo Opening %URL% ...
echo Tip for 2GB RAM: keep only this one browser tab open.
echo Recommended browser: Firefox 115 ESR (last patched for Win7).
echo.
rem Prefer Firefox if installed, else default browser.
if exist "%ProgramFiles%\Mozilla Firefox\firefox.exe" (
  start "" "%ProgramFiles%\Mozilla Firefox\firefox.exe" "%URL%"
) else if exist "%ProgramFiles(x86)%\Mozilla Firefox\firefox.exe" (
  start "" "%ProgramFiles(x86)%\Mozilla Firefox\firefox.exe" "%URL%"
) else (
  start "" "%URL%"
)
endlocal
