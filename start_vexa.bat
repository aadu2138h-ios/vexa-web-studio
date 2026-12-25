@echo off
cd /d "%~dp0"
title Vexa Studio Server

echo ============================================
echo   Vexa Web Studio - Local Server Launcher
echo ============================================
echo Starting server at http://127.0.0.1:8000 ...

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8000"

where python >nul 2>&1
if %errorlevel%==0 (
    python server.py
) else (
    py -3 server.py
)

if %errorlevel% neq 0 (
    echo.
    echo Server exited with an error. Make sure Python 3 is installed.
    pause
)
