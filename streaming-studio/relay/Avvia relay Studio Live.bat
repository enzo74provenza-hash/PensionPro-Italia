@echo off
rem Doppio clic per avviare il relay di Studio Live (YouTube / Twitch / Facebook).
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0avvia-relay.ps1"
if errorlevel 1 pause
