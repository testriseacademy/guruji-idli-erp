@echo off
title Guruji Idli ERP - Stopping Application
cd /d "%~dp0"
echo Stopping Guruji Idli ERP Web Server (port 3000)...
powershell -Command "Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"
echo Stopping Local PostgreSQL Database...
powershell -ExecutionPolicy Bypass -File "%~dp0scripts\db-stop.ps1"
echo Guruji Idli ERP stopped cleanly.
timeout /t 3 /nobreak >nul
