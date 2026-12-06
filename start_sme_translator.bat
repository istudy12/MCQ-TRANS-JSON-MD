@echo off
setlocal enabledelayedexpansion
title SME NCERT EN <-> GU Translation & MCQ Studio
cd /d "%~dp0"

echo ============================================================
echo   SME NCERT EN ^<--^> GU Translation ^& MCQ Solution Studio
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js 22+ from https://nodejs.org/
    pause
    exit /b 1
)

if not exist ".env" (
    if exist ".env.example" (
        copy ".env.example" ".env" >nul
        echo [INFO] Created .env from .env.example.
        echo [NOTE] Open .env and add your GEMINI_API_KEY to enable live AI calls.
        echo        Local Word Bank and Cached Outputs work offline without an API key.
        echo.
    )
)

if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

echo [INFO] Starting local server at http://localhost:3000 ...
echo [INFO] Press Ctrl+C to stop the server.
echo.

start "" /b cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000"
call npm.cmd run dev

pause
