@echo off
title Account Manager - Desktop App
cd /d "%~dp0"
echo ========================================================
echo   Account Manager - Desktop Application
echo ========================================================
echo.
set NODE_ENV=production
call npx electron . --enable-logging
echo.
echo Aplikasi Electron telah ditutup.
pause
