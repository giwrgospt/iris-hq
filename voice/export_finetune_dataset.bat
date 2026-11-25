@echo off
rem Pack the recorded fine-tune sets into iris-asr-lab\finetune\iris-voice-finetune.zip (for Kaggle). Double-click.
cd /d "%~dp0"
set "PYTHONIOENCODING=utf-8"
"%~dp0venv\Scripts\python.exe" -B iris-asr-lab\finetune\export_dataset.py
if not errorlevel 1 explorer /select,"%~dp0iris-asr-lab\finetune\iris-voice-finetune.zip"
pause
