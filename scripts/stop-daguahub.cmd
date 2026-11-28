@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-daguahub.ps1"
echo.
echo Daguahub stopped. You can close this window.
pause
