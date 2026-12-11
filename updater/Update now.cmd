@echo off
rem Get the newest Q-notes into this folder now (no task needed).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
pause
