@echo off
rem Stops the automatic updates (removes the "Q-notes updater" task).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1" -Uninstall
pause
