@echo off
rem Double-click once: Q-notes checks GitHub every 3 hours and puts the newest
rem version into this folder (Windows Task Scheduler, task "Q-notes updater").
rem It also updates right now. Your notes are not touched.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1" -Install
echo.
echo Log: %LOCALAPPDATA%\Q-notes\updater.log
pause
