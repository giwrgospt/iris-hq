@echo off
rem Record one fine-tune phrase set (50 phrases, ~15 min). Usage: record_finetune_set.bat 1   (= set-01)
rem Close Iris HQ / Iris Voice first: the microphone must be free. You can stop and resume any time.
setlocal
set "N=%~1"
if "%N%"=="" set /p "N=Which set (1-14)? "
if %N% LSS 10 set "N=0%N%"
call "%~dp0record_iris_samples.bat" --set set-%N%
