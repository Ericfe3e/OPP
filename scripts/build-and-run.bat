@echo off
rem Build the portable exe and launch it.
rem Double-click this file, or run it from a terminal.
chcp 65001 >nul
setlocal
cd /d "%~dp0.."

rem cargo is not on PATH by default on this machine.
set "PATH=%PATH%;%USERPROFILE%\.cargo\bin"

rem This machine reaches GitHub/crates.io through a local proxy that rewrites TLS.
rem Without these, cargo fails with CRYPT_E_NO_REVOCATION_CHECK.
set "CARGO_HTTP_CHECK_REVOKE=false"
set "CARGO_NET_GIT_FETCH_WITH_CLI=true"
set "GIT_SSL_NO_VERIFY=1"
set "CARGO_BUILD_JOBS=4"

echo.
echo [1/3] Cleaning dist ...
if exist "dist" rmdir /s /q "dist"

echo [2/3] Building (first run can take 10+ min, later runs ~1 min) ...
call pnpm tauri build --no-bundle
if errorlevel 1 (
  echo.
  echo Build failed. Scroll up for the error.
  pause
  exit /b 1
)

echo [3/3] Launching ...
rem Redirect handles so a caller piping this script's output does not hang
rem waiting for the app to exit.
start "" "src-tauri\target\release\opp.exe" >nul 2>&1
echo Done.
timeout /t 2 >nul
