@echo off
setlocal
set "IRIS_HQ_WORKSPACE=%~dp0.."
set "IRIS_HQ_APP_DATA=%~dp0.satoru\desktop"
if not exist "%IRIS_HQ_APP_DATA%" mkdir "%IRIS_HQ_APP_DATA%"
if exist "%~dp0release\win-unpacked\Iris HQ.exe" (
  start "" "%~dp0release\win-unpacked\Iris HQ.exe"
  exit /b 0
)
echo Packaged executable not found. Run npm run build:app in the app folder.
exit /b 1
