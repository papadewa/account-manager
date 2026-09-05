@echo off
title Account Manager - Production
cd /d "%~dp0"
echo === Account Manager - Production ===
echo Launching... (jangan tutup window ini, tutup Electron dulu baru tekan key)
echo.
set NODE_ENV=production
"node_modules\electron\dist\electron.exe" . --enable-logging
echo.
echo Electron tertutup. Tekan key untuk tutup window ini.
pause