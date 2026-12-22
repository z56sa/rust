@echo off
rem Starts the Anime Slayer relay that gives the deployed site Arabic
rem hardsubbed streams. Anime Slayer blocks datacenter IPs (Render gets 403),
rem so the requests are forwarded from this computer.
rem
rem Keep this window (or the hidden startup shortcut) running whenever you
rem want the site to play Arabic episodes.

setlocal
cd /d "%~dp0"

set "RUNTIME=%LOCALAPPDATA%\slayer-relay"
if not exist "%RUNTIME%" mkdir "%RUNTIME%"

set "NODE=%RUNTIME%\node.exe"
if not exist "%NODE%" set "NODE=node"

:loop
"%NODE%" scripts\slayer-relay.mjs --tunnel >> "%RUNTIME%\relay.log" 2>&1
echo [%date% %time%] relay exited, restarting in 10s... >> "%RUNTIME%\relay.log"
timeout /t 10 /nobreak >nul
goto loop
