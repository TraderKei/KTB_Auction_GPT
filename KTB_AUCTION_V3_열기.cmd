@echo off
setlocal
set "PYTHON=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if not exist "%PYTHON%" set "PYTHON=python"
"%PYTHON%" -u "%~dp0scripts\open_ktb_auction_v3.py"
if errorlevel 1 pause
