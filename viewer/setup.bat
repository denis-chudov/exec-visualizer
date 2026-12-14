@echo off
rem One-time setup of the voice-over (CPU torch, Silero, ...). Extra options: --venv, --no-model
cd /d "%~dp0"
py -3 tools\setup.py %*
if errorlevel 9009 python tools\setup.py %*
pause
