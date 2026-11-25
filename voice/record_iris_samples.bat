@echo off
setlocal
cd /d "%~dp0"
set "PYTHON=%~dp0venv\Scripts\python.exe"
set "PYTHONPATH="
set "PYTHONNOUSERSITE=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "PYTHONIOENCODING=utf-8"
set "TEMP=%~dp0.cache\tmp"
set "TMP=%TEMP%"
set "HF_HUB_OFFLINE=1"
set "TRANSFORMERS_OFFLINE=1"
if not exist "%TEMP%" mkdir "%TEMP%"
if not exist "%PYTHON%" (
  echo Missing workspace Python runtime. Nothing was recorded.
  pause
  exit /b 1
)
"%PYTHON%" -B iris_corpus.py %*
if errorlevel 1 pause
endlocal
