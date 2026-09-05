@echo off
title Account Manager - Quick (no build)
cd /d "%~dp0"
echo Quick launch - using existing dist/dist-electron (no vite build)
npx cross-env NODE_ENV=production npx electron . --enable-logging
pause
