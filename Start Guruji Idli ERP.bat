@echo off
title Guruji Idli ERP - Starting Application...
cd /d "%~dp0"
echo ============================================
echo   Starting Guruji Idli ERP... Please wait
echo ============================================
echo.
echo [1/3] Checking Database on port 5433...
powershell -Command "try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 5433); $c.Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
    echo Starting PostgreSQL Database...
    start "Guruji Idli Database" /min cmd /c "cd /d ""%~dp0"" && ""C:\Program Files\PostgreSQL\14\bin\postgres.exe"" -D ""%~dp0.pgdata"" -p 5433"
    timeout /t 4 /nobreak >nul
)

echo [2/3] Checking ERP Server on http://localhost:3000 ...
powershell -Command "try { $r = Invoke-WebRequest -Uri 'http://localhost:3000/login' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }"
if errorlevel 1 (
    echo Starting Guruji Idli ERP Web Server...
    start "Guruji Idli ERP Server" /min cmd /c "cd /d ""%~dp0"" && npm run start"
    timeout /t 4 /nobreak >nul
)

echo [3/3] Opening Guruji Idli ERP in Browser...
start "" "http://localhost:3000/login"
echo.
echo Guruji Idli ERP is READY at http://localhost:3000/login
timeout /t 3 /nobreak >nul
