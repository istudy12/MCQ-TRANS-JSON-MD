@echo off
setlocal enabledelayedexpansion
echo ======================================================
echo  SME NCERT EN/GU Hybrid Local AI Setup (Ollama)
echo ======================================================
echo.

set "OLLAMA_EXE="
where ollama >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    set "OLLAMA_EXE=ollama"
)
if not defined OLLAMA_EXE if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
    set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
)
if not defined OLLAMA_EXE if exist "%ProgramFiles%\Ollama\ollama.exe" (
    set "OLLAMA_EXE=%ProgramFiles%\Ollama\ollama.exe"
)

if not defined OLLAMA_EXE (
    echo [!] Ollama is not installed on this PC yet.
    where winget >nul 2>nul
    if %ERRORLEVEL% EQU 0 (
        echo [*] Installing Ollama automatically via winget...
        winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements
        if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
            set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
        ) else if exist "%ProgramFiles%\Ollama\ollama.exe" (
            set "OLLAMA_EXE=%ProgramFiles%\Ollama\ollama.exe"
        )
    )
)

if not defined OLLAMA_EXE (
    echo.
    echo [!] Could not locate Ollama automatically.
    echo     Opening https://ollama.com/download in your browser...
    start https://ollama.com/download
    echo     Install OllamaSetup.exe, then double-click setup_ollama_models.bat again.
    pause
    exit /b 1
)

echo [OK] Using Ollama: "%OLLAMA_EXE%"
echo.

REM Ensure local Ollama server is running before pulling models
curl -s http://localhost:11434/api/tags >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [*] Starting Ollama background service...
    start "" /B "%OLLAMA_EXE%" serve
    timeout /t 4 /nobreak >nul
)

echo [1/2] Pulling TranslateGemma 4B (fast EN/GU textbook translator)...
"%OLLAMA_EXE%" pull translategemma:4b

echo.
echo [2/2] Pulling Gemma 4 E4B (reasoning + structured JSON MCQ solver)...
"%OLLAMA_EXE%" pull gemma4:e4b

echo.
echo ======================================================
echo  Done! Installed local models:
"%OLLAMA_EXE%" list
echo ======================================================
pause
