@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-breeze-tts.ps1" %*
if errorlevel 1 pause
endlocal
